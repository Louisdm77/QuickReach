import "server-only";
import { queuePush } from "@/modules/notifications/server";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent } from "@/platform/events";
import { alertFreeRiders } from "./notify";

/**
 * Automatic rider matching. When a delivery starts looking for a rider it is
 * offered to the few free riders nearest the pickup, all at once; the first to
 * accept gets it. If they say no or don't answer in time, the next nearest are
 * asked, and so on. When there is nobody left to ask, the job opens to every
 * rider in the city (the open job list), so it can never get stuck.
 *
 * There is no background worker: each step is taken when something happens
 * (the job is released, a rider answers) or when a rider's or the sender's page
 * refreshes (advanceDispatch). Offers simply run out at their time.
 *
 * Offers are logistics.delivery_assignments rows with status "offered"; the
 * ones made here carry a dispatch_decision_id (a sender's own request for one
 * rider has none). "Open to everyone" is a dispatch decision with outcome
 * "no_candidates" made since the delivery last started looking.
 */
export const OFFER_SECONDS = 30;
export const WAVE_SIZE = 3;
/** A rider's location only counts if it was reported this recently (phones report every 15 seconds while the page is open). */
const POSITION_FRESH_MINUTES = 3;
/** Riders this close together count as equally near: the one who has waited longest goes first. */
const SAME_DISTANCE_METRES = 300;
/** A rider who lets this many offers run out in a row is set to offline. */
const MISSED_OFFERS_BEFORE_OFFLINE = 2;
const STRATEGY = "nearest_riders";

export type DispatchStep = "offered" | "waiting" | "open" | "not_searching";

type Candidate = { id: string; user_id: string; metres: number; free_since: Date };

/**
 * One step for one delivery. The caller's transaction must already hold the
 * delivery's row lock (or have just created or moved it), so two steps for the
 * same delivery never overlap.
 */
export async function offerToNearest(tx: Tx, deliveryId: string): Promise<DispatchStep> {
  const [d] = await tx<{ organization_id: string; city_id: string; required_vehicle_type: string | null; status: string; reference: string; area: string | null; line1: string }[]>`
    select d.organization_id, d.city_id, d.required_vehicle_type, d.status, d.reference, p.area, p.line1
    from logistics.deliveries d
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    where d.id = ${deliveryId}`;
  if (!d || d.status !== "searching_for_driver") return "not_searching";

  // Offers that ran out with no answer are closed, and riders who keep missing them go offline.
  const missed = await tx<{ driver_id: string; auto: boolean }[]>`
    update logistics.delivery_assignments
    set status = 'expired', responded_at = now(), release_reason = 'no_answer'
    where delivery_id = ${deliveryId} and status = 'offered' and offer_expires_at <= now()
    returning driver_id, dispatch_decision_id is not null as auto`;
  await setOfflineIfNotAnswering(tx, missed.filter((m) => m.auto).map((m) => m.driver_id), deliveryId, d.organization_id);

  const [live] = await tx`
    select 1 from logistics.delivery_assignments where delivery_id = ${deliveryId} and status = 'offered' and offer_expires_at > now() limit 1`;
  if (live) return "waiting";
  const [open] = await tx`
    select 1 from logistics.dispatch_decisions x join logistics.deliveries d on d.id = x.delivery_id
    where x.delivery_id = ${deliveryId} and x.outcome = 'no_candidates' and x.decided_at >= d.status_changed_at limit 1`;
  if (open) return "open";

  const candidates = await tx<Candidate[]>`
    select dr.id, dr.user_id,
           extensions.st_distance(p.point::extensions.geography, s.point::extensions.geography)::float8 as metres,
           greatest(a.changed_at, coalesce((select max(j.delivered_at) from logistics.deliveries j where j.assigned_driver_id = dr.id), a.changed_at)) as free_since
    from fleet.drivers dr
    join fleet.driver_availability a on a.driver_id = dr.id and a.state = 'online'
    join fleet.driver_positions p on p.driver_id = dr.id and p.recorded_at > now() - make_interval(mins => ${POSITION_FRESH_MINUTES})
    join logistics.delivery_stops s on s.delivery_id = ${deliveryId} and s.kind = 'pickup'
    left join fleet.driver_vehicles dv on dv.driver_id = dr.id and dv.ended_at is null
    left join fleet.vehicles v on v.id = dv.vehicle_id
    where dr.status = 'active' and dr.home_city_id = ${d.city_id}
      and (${d.required_vehicle_type}::text is null or v.type = ${d.required_vehicle_type})
      -- not on a job now
      and not exists (select 1 from logistics.deliveries j where j.assigned_driver_id = dr.id
                      and j.status in ('assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning'))
      -- hasn't already said no to, handed back or ignored this job
      and not exists (select 1 from logistics.delivery_assignments x where x.delivery_id = ${deliveryId} and x.driver_id = dr.id
                      and (x.status in ('offered', 'declined', 'released') or (x.status = 'expired' and x.release_reason = 'no_answer')))
      -- isn't being asked about another job right now
      and not exists (select 1 from logistics.delivery_assignments o where o.driver_id = dr.id
                      and o.status = 'offered' and o.offer_expires_at > now())
    order by floor(extensions.st_distance(p.point::extensions.geography, s.point::extensions.geography) / ${SAME_DISTANCE_METRES}), free_since, metres
    limit ${WAVE_SIZE}`;

  if (candidates.length === 0) {
    await tx`
      insert into logistics.dispatch_decisions (delivery_id, strategy, strategy_version, candidates, outcome)
      values (${deliveryId}, ${STRATEGY}, 1, ${tx.json([])}, 'no_candidates')`;
    const eventId = await emitEvent(tx, { type: "delivery.opened_to_all_riders", aggregateType: "delivery", aggregateId: deliveryId, organizationId: d.organization_id, payload: { reference: d.reference } });
    await alertFreeRiders(tx, deliveryId, eventId);
    return "open";
  }

  const [decision] = await tx<{ id: string }[]>`
    insert into logistics.dispatch_decisions (delivery_id, strategy, strategy_version, candidates, outcome)
    values (${deliveryId}, ${STRATEGY}, 1,
            ${tx.json(candidates.map((c) => ({ driverId: c.id, metres: Math.round(c.metres), freeSince: c.free_since.toISOString() })))}, 'offered')
    returning id`;
  for (const c of candidates) {
    await tx`
      insert into logistics.delivery_assignments (delivery_id, organization_id, driver_id, status, offered_at, offer_expires_at, dispatch_decision_id)
      values (${deliveryId}, ${d.organization_id}, ${c.id}, 'offered', now(), now() + make_interval(secs => ${OFFER_SECONDS}), ${decision!.id})`;
  }
  const eventId = await emitEvent(tx, {
    type: "delivery.offered_to_riders", aggregateType: "delivery", aggregateId: deliveryId, organizationId: d.organization_id,
    payload: { reference: d.reference, driverIds: candidates.map((c) => c.id) },
  });
  await queuePush(tx, {
    userIds: candidates.map((c) => c.user_id),
    template: "rider.job_offer",
    inApp: false, // gone within seconds; the rider page lists open jobs
    sourceEventId: eventId,
    message: { title: "New delivery near you", body: `Pickup near ${d.area ?? d.line1}. Open Deliverr and accept within ${OFFER_SECONDS} seconds.`, url: "/rider" },
  });
  return "offered";
}

/** Riders who let several offers in a row run out are set to offline, and told why. */
async function setOfflineIfNotAnswering(tx: Tx, driverIds: string[], deliveryId: string, organizationId: string): Promise<void> {
  if (driverIds.length === 0) return;
  const away = await tx<{ id: string; user_id: string }[]>`
    select dr.id, dr.user_id
    from fleet.drivers dr
    join fleet.driver_availability a on a.driver_id = dr.id and a.state = 'online'
    where dr.id = any(${driverIds}::uuid[])
      and (select count(*) from logistics.delivery_assignments x
           where x.driver_id = dr.id and x.status = 'expired' and x.release_reason = 'no_answer'
             and x.dispatch_decision_id is not null and x.offered_at > a.changed_at) >= ${MISSED_OFFERS_BEFORE_OFFLINE}
      and not exists (select 1 from logistics.deliveries j where j.assigned_driver_id = dr.id
                      and j.status in ('assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning'))`;
  if (away.length === 0) return;
  await tx`
    update fleet.driver_availability set state = 'offline', changed_at = now()
    where driver_id = any(${away.map((r) => r.id)}::uuid[])`;
  const eventId = await emitEvent(tx, {
    type: "rider.set_offline_not_answering", aggregateType: "delivery", aggregateId: deliveryId, organizationId,
    payload: { driverIds: away.map((r) => r.id) },
  });
  await queuePush(tx, {
    userIds: away.map((r) => r.user_id),
    template: "rider.set_offline",
    sourceEventId: eventId,
    message: { title: "You're now offline", body: `You missed ${MISSED_OFFERS_BEFORE_OFFLINE} job offers, so we stopped sending them. Go online again when you're ready.`, url: "/rider" },
  });
}

/**
 * Takes the next step for deliveries that are due one (their offers ran out, or
 * nothing has been tried yet). Called when a rider's or sender's page loads:
 * a cheap check first, so most calls do nothing.
 */
export async function advanceDispatch(requestId: string | null, cityId?: string, limit = 5): Promise<void> {
  const sql = db();
  const due = await sql<{ id: string }[]>`
    select d.id from logistics.deliveries d
    where d.status = 'searching_for_driver' ${cityId ? sql`and d.city_id = ${cityId}` : sql``}
      and not exists (select 1 from logistics.delivery_assignments a
                      where a.delivery_id = d.id and a.status = 'offered' and a.offer_expires_at > now())
      and not exists (select 1 from logistics.dispatch_decisions x
                      where x.delivery_id = d.id and x.outcome = 'no_candidates' and x.decided_at >= d.status_changed_at)
    order by d.status_changed_at
    limit ${limit}`;
  for (const { id } of due) {
    await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
      // Skip a delivery someone else is working on this instant (a rider accepting it, another page's step).
      const [mine] = await tx`select 1 from logistics.deliveries where id = ${id} and status = 'searching_for_driver' for update skip locked`;
      if (mine) await offerToNearest(tx, id);
    });
  }
}
