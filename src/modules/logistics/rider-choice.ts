import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { queuePush, queueSms } from "@/modules/notifications/server";
import { db, type Sql, type Tx, withTransaction } from "@/platform/db";
import { publicObjectUrl, RIDER_PHOTOS_BUCKET } from "@/platform/storage";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { advanceDispatch } from "./auto-dispatch";
import { lockDelivery } from "./transitions";

/**
 * Manual rider choice is a last-resort fallback, not part of normal dispatch.
 * Automatic matching must first exhaust riders with fresh locations and open
 * the delivery to the city; only then, and after the initial minute, can the
 * sender or business ask an available rider directly.
 */
export const REQUEST_RIDER_MINUTES = 2;
/** How long the automatic search runs before the sender may choose a rider themselves. */
export const CHOOSE_AFTER_SECONDS = 60;
const MAX_REQUESTS_PER_DELIVERY = 5;
/** A rider's location counts for the distance only if it's this recent. */
const POSITION_FRESH_MINUTES = 3;

export type AvailableRider = { driverId: string; firstName: string; deliveries: number; vehicle: string; distanceKm: number | null; ratingAverage: number | null; ratingCount: number; photoUrl: string };
/** The latest request: still waiting, or it ran out, or the rider said no. */
export type RiderRequest = { firstName: string; until: Date; state: "waiting" | "ran_out" | "declined" } | null;

type Booking = { id: string; organization_id: string; pickup_branch_id: string | null; city_id: string; required_vehicle_type: string | null; status: string; choose_at: Date; can_choose: boolean; dispatch_open: boolean };
type Who = { organizationId?: string };

function scopeFor(actor: Actor, who: Who): { organizationId: string } | { senderCustomerId: string } {
  if (who.organizationId) return { organizationId: who.organizationId };
  authorize(actor, "customer.deliveries.track");
  if (!actor.customerId) throw ForbiddenError("delivery.not_customer");
  return { senderCustomerId: actor.customerId };
}

/** The delivery, only if it belongs to whoever is asking. */
async function loadBooking(sql: Sql | Tx, reference: string, scope: ReturnType<typeof scopeFor>): Promise<Booking> {
  const [d] = await sql<Booking[]>`
    select d.id, d.organization_id, d.pickup_branch_id, d.city_id, d.required_vehicle_type, d.status,
           d.status_changed_at + make_interval(secs => ${CHOOSE_AFTER_SECONDS}) as choose_at,
           now() >= d.status_changed_at + make_interval(secs => ${CHOOSE_AFTER_SECONDS}) as can_choose,
           exists (
             select 1 from logistics.dispatch_decisions x
             where x.delivery_id = d.id and x.outcome = 'no_candidates' and x.decided_at >= d.status_changed_at
           ) as dispatch_open
    from logistics.deliveries d left join logistics.delivery_requests r on r.id = d.delivery_request_id
    where d.reference = ${reference}
      and ${"organizationId" in scope ? sql`d.organization_id = ${scope.organizationId}` : sql`r.sender_customer_id = ${scope.senderCustomerId}`}`;
  if (!d) throw NotFoundError("delivery");
  return d;
}

/** Free riders who could take this job now, nearest first (at most 10). */
async function freeRiders(sql: Sql | Tx, d: Booking): Promise<AvailableRider[]> {
  const rows = await sql<{ id: string; name: string; deliveries: number; vehicle: string | null; km: number | null; rating_average: number | null; rating_count: number; photo_path: string }[]>`
    select dr.id, split_part(u.display_name, ' ', 1) as name, dr.profile_photo_path as photo_path,
           (select count(*)::int from logistics.deliveries x where x.assigned_driver_id = dr.id and x.status = 'delivered') as deliveries,
           nullif(concat_ws(' ', v.color, v.make, v.type), '') as vehicle,
           case when p.recorded_at > now() - make_interval(mins => ${POSITION_FRESH_MINUTES})
                then round((extensions.st_distance(p.point::extensions.geography, s.point::extensions.geography) / 1000)::numeric, 1)::float8 end as km,
           rr.average as rating_average, rr.count as rating_count
    from fleet.drivers dr
    join identity.users u on u.id = dr.user_id
    join fleet.driver_availability a on a.driver_id = dr.id and a.state = 'online'
    join logistics.delivery_stops s on s.delivery_id = ${d.id} and s.kind = 'pickup'
    left join fleet.driver_positions p on p.driver_id = dr.id
    left join fleet.driver_vehicles dv on dv.driver_id = dr.id and dv.ended_at is null
    left join fleet.vehicles v on v.id = dv.vehicle_id
    left join lateral (
      select round(avg(r.rating)::numeric, 1)::float8 as average, count(*)::int as count
      from engagement.reviews r
      where r.driver_id = dr.id and r.target = 'driver' and r.status = 'published'
    ) rr on true
    where dr.status = 'active' and dr.home_city_id = ${d.city_id}
       and dr.profile_photo_path is not null
      and (${d.required_vehicle_type}::text is null or v.type = ${d.required_vehicle_type})
      -- not on a job now
      and not exists (select 1 from logistics.deliveries j where j.assigned_driver_id = dr.id
                      and j.status in ('assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning'))
      -- hasn't said no to (or handed back) this job, and isn't being asked about it right now
      and not exists (select 1 from logistics.delivery_assignments x where x.delivery_id = ${d.id} and x.driver_id = dr.id
                      and (x.status in ('declined', 'released') or (x.status = 'offered' and x.offer_expires_at > now())))
      -- isn't being asked about another job right now
      and not exists (select 1 from logistics.delivery_assignments o where o.driver_id = dr.id and o.delivery_id <> ${d.id}
                      and o.status = 'offered' and o.offer_expires_at > now())
    order by km nulls last, deliveries desc
    limit 10`;
  return Promise.all(rows.map(async (r) => ({ driverId: r.id, firstName: r.name, deliveries: r.deliveries, vehicle: r.vehicle ?? "Rider", distanceKm: r.km, ratingAverage: r.rating_average, ratingCount: r.rating_count, photoUrl: await publicObjectUrl(RIDER_PHOTOS_BUCKET, r.photo_path) })));
}

async function latestRequest(sql: Sql | Tx, deliveryId: string): Promise<RiderRequest> {
  const [row] = await sql<{ name: string; until: Date; status: string; live: boolean }[]>`
    select split_part(u.display_name, ' ', 1) as name, a.offer_expires_at as until, a.status, a.offer_expires_at > now() as live
    from logistics.delivery_assignments a
    join fleet.drivers dr on dr.id = a.driver_id join identity.users u on u.id = dr.user_id
    where a.delivery_id = ${deliveryId} and a.dispatch_decision_id is null -- the sender's own requests, not the automatic offers
      and (a.status = 'offered' or (a.status = 'declined' and a.offer_expires_at > a.offered_at + interval '1 minute'))
    order by a.id desc -- ids are made in time order: this is the newest request
    limit 1`;
  if (!row) return null;
  const state = row.status === "declined" ? "declined" : row.live ? "waiting" : "ran_out";
  return { firstName: row.name, until: row.until, state };
}

export type RiderChoice = {
  riders: AvailableRider[];
  request: RiderRequest;
  /** The sender may choose a rider themselves from this time (the automatic search goes first). */
  chooseAt: Date;
  canChoose: boolean;
};

/** The riders to choose from (only while the delivery is looking for a rider, and after the automatic search has had its minute), and the latest request. */
export async function ridersToChoose(actor: Actor, reference: string, who: Who = {}): Promise<RiderChoice> {
  const sql = db();
  const scope = scopeFor(actor, who);
  const d = await loadBooking(sql, reference, scope);
  if ("organizationId" in scope) authorize(actor, "deliveries.create", { organizationId: d.organization_id, branchId: d.pickup_branch_id });
  if (d.status !== "searching_for_driver") return { riders: [], request: null, chooseAt: d.choose_at, canChoose: false };
  // Offers that ran out move on to the next riders when the sender's page refreshes.
  await advanceDispatch(null, d.city_id).catch(() => undefined);
  const request = await latestRequest(sql, d.id);
  const canChoose = d.can_choose && d.dispatch_open;
  const riders = !canChoose || request?.state === "waiting" ? [] : await freeRiders(sql, d);
  return { riders, request, chooseAt: d.choose_at, canChoose };
}

/** Ask one rider to take the job. It is kept for them for a few minutes. */
export async function requestRider(actor: Actor, reference: string, driverId: string, requestId: string, who: Who = {}): Promise<void> {
  const scope = scopeFor(actor, who);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const locked = await lockDelivery(tx, reference);
    const d = await loadBooking(tx, reference, scope);
    if ("organizationId" in scope) authorize(actor, "deliveries.create", { organizationId: d.organization_id, branchId: d.pickup_branch_id });
    if (locked.status !== "searching_for_driver") throw ConflictError("delivery.not_searching", "A rider has already taken this job.");
    if (!d.can_choose || !d.dispatch_open) {
      throw ConflictError("delivery.choose_later", "Dehlivar is still matching this delivery automatically. You can choose a rider only after the automatic search has exhausted nearby riders.");
    }
    const [{ asked } = { asked: 0 }] = await tx<{ asked: number }[]>`
      select count(*)::int as asked from logistics.delivery_assignments
      where delivery_id = ${d.id} and dispatch_decision_id is null
        and (status = 'offered' or (status in ('declined', 'expired') and offer_expires_at > offered_at + interval '1 minute'))`;
    if (asked >= MAX_REQUESTS_PER_DELIVERY) throw ConflictError("delivery.too_many_requests", "You've asked several riders already. The job stays open to every rider nearby.");
    if (!(await freeRiders(tx, d)).some((r) => r.driverId === driverId)) {
      throw ConflictError("delivery.rider_unavailable", "That rider isn't free any more. Please choose another.");
    }
    // Any offer still open (an earlier request that ran out, or the automatic offers) is closed: the sender's choice comes first.
    await tx`update logistics.delivery_assignments set status = 'expired', responded_at = now(), release_reason = 'sender_chose' where delivery_id = ${d.id} and status = 'offered'`;
    await tx`
      insert into logistics.delivery_assignments (delivery_id, organization_id, driver_id, status, offered_at, offer_expires_at)
      values (${d.id}, ${d.organization_id}, ${driverId}, 'offered', now(), now() + make_interval(mins => ${REQUEST_RIDER_MINUTES}))`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.rider_requested", resourceType: "delivery", resourceId: d.id, after: { driverId } });
    const eventId = await emitEvent(tx, { type: "delivery.rider_requested", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference, driverId } });
    const [r] = await tx<{ user_id: string; phone: string | null; area: string | null; line1: string }[]>`
      select dr.user_id, dr.contact_phone_e164 as phone, s.area, s.line1 from fleet.drivers dr
      join logistics.delivery_stops s on s.delivery_id = ${d.id} and s.kind = 'pickup' where dr.id = ${driverId}`;
    if (r) {
      const where = r.area ?? r.line1;
      await queuePush(tx, {
        userIds: [r.user_id], template: "rider.requested", sourceEventId: eventId,
        message: { title: "You've been chosen for a delivery", body: `A customer chose you for a job near ${where}. Accept it within ${REQUEST_RIDER_MINUTES} minutes.`, url: "/rider" },
      });
      if (r.phone) await queueSms(tx, { template: "rider.requested", phone: r.phone, userId: r.user_id, sourceEventId: eventId, variables: { area: where } });
    }
  });
}
