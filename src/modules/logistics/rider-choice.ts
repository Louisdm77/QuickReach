import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { queuePush, queueSms } from "@/modules/notifications/server";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { alertFreeRiders, pushDeliveryStage } from "./notify";
import { lockDelivery } from "./transitions";

/**
 * Choosing a rider. While a delivery is looking for a rider, the sender (or the
 * business) can see the riders who are free near the pickup, with their rating,
 * and ask one of them. The job is then kept for that rider for a few minutes
 * (other riders don't see it); if they don't take it in time, or say no, it is
 * open to every rider again.
 */
export const REQUEST_RIDER_MINUTES = 5;
const MAX_REQUESTS_PER_DELIVERY = 6;
const POSITION_FRESH_MIN = 30;

export type AvailableRider = {
  driverId: string;
  firstName: string;
  rating: number | null;
  ratings: number;
  deliveries: number;
  vehicle: string;
  /** From the pickup, when we know where the rider is. */
  distanceKm: number | null;
};

export type RiderRequest = { firstName: string; until: Date } | null;

type Target = { id: string; organization_id: string; city_id: string; required_vehicle_type: string | null; status: string };

/** Riders who could take this job right now, nearest first. */
async function availableFor(sql: ReturnType<typeof db> | Tx, d: Target): Promise<AvailableRider[]> {
  const rows = await sql<{ id: string; name: string; rating: number | null; ratings: number; deliveries: number; vehicle: string | null; km: number | null }[]>`
    select dr.id, split_part(u.display_name, ' ', 1) as name,
           (select round(avg(r.rating)::numeric, 1)::float8 from engagement.reviews r where r.driver_id = dr.id and r.target = 'driver' and r.status = 'published') as rating,
           (select count(*)::int from engagement.reviews r where r.driver_id = dr.id and r.target = 'driver' and r.status = 'published') as ratings,
           (select count(*)::int from logistics.deliveries x where x.assigned_driver_id = dr.id and x.status = 'delivered') as deliveries,
           nullif(concat_ws(' ', v.color, v.make, v.type), '') as vehicle,
           case when p.recorded_at > now() - make_interval(mins => ${POSITION_FRESH_MIN})
                then round((extensions.st_distance(p.point::extensions.geography, s.point::extensions.geography) / 1000)::numeric, 1)::float8 end as km
    from fleet.drivers dr
    join identity.users u on u.id = dr.user_id
    join fleet.driver_availability a on a.driver_id = dr.id and a.state = 'online'
    join logistics.delivery_stops s on s.delivery_id = ${d.id} and s.kind = 'pickup'
    left join fleet.driver_positions p on p.driver_id = dr.id
    left join fleet.driver_vehicles dv on dv.driver_id = dr.id and dv.ended_at is null
    left join fleet.vehicles v on v.id = dv.vehicle_id
    where dr.status = 'active' and dr.home_city_id = ${d.city_id}
      and (${d.required_vehicle_type}::text is null or v.type = ${d.required_vehicle_type})
      and not exists (select 1 from logistics.deliveries j where j.assigned_driver_id = dr.id
                      and j.status in ('assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning'))
      and not exists (select 1 from logistics.delivery_assignments x where x.delivery_id = ${d.id} and x.driver_id = dr.id
                      and x.status in ('declined', 'released', 'expired'))
      -- Already asked for another job right now.
      and not exists (select 1 from logistics.delivery_assignments o where o.driver_id = dr.id and o.delivery_id <> ${d.id}
                      and o.status = 'offered' and o.offer_expires_at > now())
    order by km nulls last, rating desc nulls last
    limit 10`;
  return rows.map((r) => ({ driverId: r.id, firstName: r.name, rating: r.rating, ratings: r.ratings, deliveries: r.deliveries, vehicle: r.vehicle ?? "Rider", distanceKm: r.km }));
}

async function currentRequest(sql: ReturnType<typeof db> | Tx, deliveryId: string): Promise<RiderRequest> {
  const [row] = await sql<{ name: string; until: Date }[]>`
    select split_part(u.display_name, ' ', 1) as name, a.offer_expires_at as until
    from logistics.delivery_assignments a join fleet.drivers dr on dr.id = a.driver_id join identity.users u on u.id = dr.user_id
    where a.delivery_id = ${deliveryId} and a.status = 'offered' and a.offer_expires_at > now()
    order by a.offered_at desc limit 1`;
  return row ? { firstName: row.name, until: row.until } : null;
}

type Scope = { senderCustomerId: string } | { organizationId: string };

async function loadTarget(sql: ReturnType<typeof db> | Tx, reference: string, scope: Scope): Promise<Target> {
  const [d] = await sql<Target[]>`
    select d.id, d.organization_id, d.city_id, d.required_vehicle_type, d.status
    from logistics.deliveries d left join logistics.delivery_requests r on r.id = d.delivery_request_id
    where d.reference = ${reference}
      and ${"senderCustomerId" in scope ? sql`r.sender_customer_id = ${scope.senderCustomerId}` : sql`d.organization_id = ${scope.organizationId}`}`;
  if (!d) throw NotFoundError("delivery");
  return d;
}

function scopeFor(actor: Actor, who: { organizationId?: string }): Scope {
  if (who.organizationId) {
    authorize(actor, "deliveries.create", { organizationId: who.organizationId });
    return { organizationId: who.organizationId };
  }
  authorize(actor, "customer.deliveries.track");
  if (!actor.customerId) throw ForbiddenError("delivery.not_customer");
  return { senderCustomerId: actor.customerId };
}

/** The riders to choose from (only while the delivery is looking for a rider), and who has been asked. */
export async function ridersToChoose(actor: Actor, reference: string, who: { organizationId?: string } = {}): Promise<{ riders: AvailableRider[]; requested: RiderRequest }> {
  const sql = db();
  const d = await loadTarget(sql, reference, scopeFor(actor, who));
  if (d.status !== "searching_for_driver") return { riders: [], requested: null };
  const [riders, requested] = await Promise.all([availableFor(sql, d), currentRequest(sql, d.id)]);
  return { riders, requested };
}

/** Ask one rider to take the job. It is kept for them for a few minutes. */
export async function requestRider(actor: Actor, reference: string, driverId: string, requestId: string, who: { organizationId?: string } = {}): Promise<void> {
  const scope = scopeFor(actor, who);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const locked = await lockDelivery(tx, reference);
    const d = await loadTarget(tx, reference, scope);
    if (locked.status !== "searching_for_driver") throw ConflictError("delivery.not_searching", "A rider has already taken this job.");
    const [{ asked } = { asked: 0 }] = await tx<{ asked: number }[]>`
      select count(*)::int as asked from logistics.delivery_assignments where delivery_id = ${d.id} and status in ('offered', 'expired', 'declined') and offered_at > now() - interval '1 day'`;
    if (asked >= MAX_REQUESTS_PER_DELIVERY) throw ConflictError("delivery.too_many_requests", "You've asked several riders. The job is open to every rider now.");
    const rider = (await availableFor(tx, d)).find((r) => r.driverId === driverId);
    if (!rider) throw ConflictError("delivery.rider_unavailable", "That rider isn't free any more. Please choose another.");
    // Asking someone else replaces an earlier request.
    await tx`
      update logistics.delivery_assignments set status = 'expired', responded_at = now()
      where delivery_id = ${d.id} and status = 'offered'`;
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
        message: { title: "You've been asked for a delivery", body: `A customer chose you for a job near ${where}. Accept it within ${REQUEST_RIDER_MINUTES} minutes.`, url: "/rider" },
      });
      if (r.phone) await queueSms(tx, { template: "rider.requested", phone: r.phone, userId: r.user_id, sourceEventId: eventId, variables: { area: where } });
    }
  });
}

/**
 * Requests nobody answered in time: open the job to every rider again (they
 * get the usual alert) and tell whoever asked. Run by the background tidy-up.
 */
export async function expireRiderRequests(requestId: string): Promise<number> {
  const expired = await db()<{ id: string; delivery_id: string; organization_id: string }[]>`
    update logistics.delivery_assignments set status = 'expired', responded_at = now()
    where status = 'offered' and offer_expires_at <= now()
    returning id, delivery_id, organization_id`;
  for (const a of expired) {
    await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
      const [d] = await tx<{ status: string }[]>`select status from logistics.deliveries where id = ${a.delivery_id}`;
      if (d?.status !== "searching_for_driver") return;
      const eventId = await emitEvent(tx, { type: "delivery.rider_request_expired", aggregateType: "delivery", aggregateId: a.delivery_id, organizationId: a.organization_id, payload: { assignmentId: a.id } });
      await alertFreeRiders(tx, a.delivery_id, eventId);
      await pushDeliveryStage(tx, a.delivery_id, "request_expired", eventId);
    });
  }
  return expired.length;
}
