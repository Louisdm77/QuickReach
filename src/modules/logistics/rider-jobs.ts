import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { recordRiderEarning } from "@/modules/payments/server";
import { queuePush, queueSms } from "@/modules/notifications/server";
import { type CurrencyCode, money, type MoneyDto } from "@/platform/money";
import type { DeliveryStatus } from "./delivery-machine";
import { sendRefundAfterCancel, settleOnCancel } from "./delivery-payment";
import { advanceDispatch, offerToNearest } from "./auto-dispatch";
import { type CancelledBy, notifyPickedUp, pushDeliveryStage, pushRiderJobCancelled } from "./notify";
import { MISSED_REASONS, type MissedReason, returnAllowedAt } from "./missed";
import { onOrderDelivered, onOrderPickedUp, onOrderReturned } from "./order-deliveries";
import { type Locked, lockDelivery, transition } from "./transitions";
import { newHandoverCode } from "./codes";

/**
 * The rider side of a delivery: approved riders go online, are offered jobs
 * near them (auto-dispatch.ts: the nearest few at once, first to accept gets
 * it), collect with the business's pickup code, and complete with the
 * recipient's code. A job nobody nearby took is open to every rider in the
 * city, as a list.
 */

/** Wrong codes allowed before the job is locked and Dehlivar must help. */
export const MAX_CODE_ATTEMPTS = 5;
/** One job at a time during the pilot. */
const MAX_ACTIVE_JOBS = 1;

// Still the rider's job while they wait for the receiver ("failed") and while bringing it back ("returning").
const ACTIVE: readonly DeliveryStatus[] = ["assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning"];

type RiderRow = { id: string; status: string; city_id: string; city_status: string; vehicle_id: string | null; vehicle_type: string | null; availability: string | null; profile_photo_path: string | null };

async function loadRider(sql: ReturnType<typeof db> | Tx, driverId: string, lock = false): Promise<RiderRow> {
  const rows = lock
    ? await sql<RiderRow[]>`
        select d.id, d.status, d.home_city_id as city_id, c.status as city_status, d.profile_photo_path,
               v.id as vehicle_id, v.type as vehicle_type, a.state as availability
        from fleet.drivers d
        join geo.cities c on c.id = d.home_city_id
        left join fleet.driver_vehicles dv on dv.driver_id = d.id and dv.ended_at is null
        left join fleet.vehicles v on v.id = dv.vehicle_id
        left join fleet.driver_availability a on a.driver_id = d.id
        where d.id = ${driverId}
        for update of d`
    : await sql<RiderRow[]>`
        select d.id, d.status, d.home_city_id as city_id, c.status as city_status, d.profile_photo_path,
               v.id as vehicle_id, v.type as vehicle_type, a.state as availability
        from fleet.drivers d
        join geo.cities c on c.id = d.home_city_id
        left join fleet.driver_vehicles dv on dv.driver_id = d.id and dv.ended_at is null
        left join fleet.vehicles v on v.id = dv.vehicle_id
        left join fleet.driver_availability a on a.driver_id = d.id
        where d.id = ${driverId}`;
  const rider = rows[0];
  if (!rider) throw ForbiddenError("rider.not_a_rider");
  return rider;
}

function requireRiderId(actor: Actor): string {
  if (!actor.driverId) throw ForbiddenError("rider.not_a_rider");
  return actor.driverId;
}

function assertApproved(rider: RiderRow): void {
  if (rider.status !== "active") {
    throw new AppError("forbidden", "rider.not_approved", "Your rider account must be approved by Dehlivar before you can take jobs.");
  }
}

// ----------------------------------------------------------- availability

export type RiderDashboard = {
  approved: boolean;
  online: boolean;
  cityOpen: boolean;
  activeJob: RiderJob | null;
  openJobs: OpenJob[];
  completedToday: number;
  /** A job this rider had accepted that was cancelled in the last CANCELLED_NOTICE_MINUTES. */
  cancelledJob: { reference: string; by: CancelledBy; at: Date } | null;
};

/** How long the rider screen keeps saying a job was cancelled. */
export const CANCELLED_NOTICE_MINUTES = 30;

function cancelledBy(reason: string | null): CancelledBy {
  if (reason === "cancelled_by_sender") return "sender";
  if (reason === "cancelled_by_business") return "business";
  return "deliverr";
}

export async function setRiderOnline(actor: Actor, online: boolean, requestId: string): Promise<void> {
  authorize(actor, "driver.location.report");
  const driverId = requireRiderId(actor);
  await withTransaction({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const rider = await loadRider(tx, driverId, true);
    if (online) {
      assertApproved(rider);
      if (!rider.profile_photo_path) throw new AppError("forbidden", "rider.photo_required", "Upload your profile photo before going online.");
      if (rider.city_status !== "pilot" && rider.city_status !== "live") {
        throw new AppError("forbidden", "rider.city_not_open", "Dehlivar deliveries have not opened in your city yet.");
      }
      if (!rider.vehicle_id) throw new AppError("forbidden", "rider.no_vehicle", "Add your vehicle before going online. Contact Dehlivar.");
    } else {
      const [busy] = await tx`select 1 from logistics.deliveries where assigned_driver_id = ${driverId} and status in ${tx(ACTIVE)}`;
      if (busy) throw ConflictError("rider.has_active_job", "Finish or hand back your current job before going offline.");
    }
    const state = online ? "online" : "offline";
    await tx`
      insert into fleet.driver_availability (driver_id, state, city_id, changed_at)
      values (${driverId}, ${state}, ${rider.city_id}, now())
      on conflict (driver_id) do update set state = excluded.state, city_id = excluded.city_id, changed_at = now()`;
    await emitEvent(tx, { type: online ? "rider.went_online" : "rider.went_offline", aggregateType: "driver", aggregateId: driverId, organizationId: null });
  });
}

// ------------------------------------------------------------------- views

/** What a rider sees before accepting: enough to decide, not the recipient's exact address or phone. */
export type OpenJob = {
  reference: string;
  businessName: string;
  pickupArea: string;
  pickupLandmark: string | null;
  dropoffArea: string;
  sizeClass: string;
  priority: string;
  tripKm: string | null;
  /** What the rider earns (their share of the fee). */
  pay: MoneyDto;
  waitingSince: Date;
  /** The job is being offered to this rider until this time (then it moves on to others). */
  requestedUntil: Date | null;
  /** Why it's offered to them: one of the nearest riders, or the sender chose them. Null for a job open to everyone. */
  offer: "nearest" | "chosen" | null;
};

export type RiderJob = {
  reference: string;
  status: DeliveryStatus;
  acceptedAt: Date;
  onWayAt: Date | null;
  arrivalDeadlineAt: Date;
  businessName: string;
  sizeClass: string;
  priority: string;
  packageDescription: string | null;
  /** What the rider earns (their share of the fee). */
  pay: MoneyDto;
  tripKm: string | null;
  codeAttemptsLeft: number;
  pickup: Stop;
  dropoff: Stop;
  /** The rider couldn't hand it over: why, and when they may take it back. */
  missed: { reason: string; returnAt: Date; canReturnNow: boolean } | null;
};

type Stop = { name: string; phone: string; line1: string; area: string | null; landmark: string | null; instructions: string | null; latitude: number; longitude: number };

const km = (m: number | null) => (m === null ? null : (m / 1000).toFixed(1));

export async function getRiderDashboard(actor: Actor): Promise<RiderDashboard> {
  authorize(actor, "driver.jobs.view");
  const driverId = requireRiderId(actor);
  const sql = db();
  const rider = await loadRider(sql, driverId);
  const approved = rider.status === "active";
  const online = approved && rider.availability === "online";
  const cityOpen = rider.city_status === "pilot" || rider.city_status === "live";
  const [activeJob, [{ count } = { count: 0 }], [cancelled]] = await Promise.all([
    approved ? findActiveJob(driverId) : Promise.resolve(null),
    sql<{ count: number }[]>`
      select count(*)::int as count from logistics.deliveries
      where assigned_driver_id = ${driverId} and status = 'delivered'
        and delivered_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'`,
    sql<{ reference: string; reason: string | null; at: Date }[]>`
      select d.reference, d.status_changed_at as at,
             (select h.reason from logistics.delivery_status_history h
              where h.delivery_id = d.id and h.to_status = 'cancelled' order by h.occurred_at desc limit 1) as reason
      from logistics.deliveries d
      where d.assigned_driver_id = ${driverId} and d.status = 'cancelled'
        and d.status_changed_at > now() - make_interval(mins => ${CANCELLED_NOTICE_MINUTES})
      order by d.status_changed_at desc limit 1`,
  ]);
  const cancelledJob = cancelled ? { reference: cancelled.reference, by: cancelledBy(cancelled.reason), at: cancelled.at } : null;
  const looking = online && !activeJob && cityOpen;
  // Offers that ran out move on to the next riders when someone's page loads (there is no background worker).
  if (looking) await advanceDispatch(null, rider.city_id).catch(() => undefined);
  const openJobs = looking ? await listOpenJobs(rider) : [];
  return { approved, online, cityOpen, activeJob, openJobs, completedToday: count, cancelledJob };
}

async function listOpenJobs(rider: RiderRow): Promise<OpenJob[]> {
  const rows = await db()<{ reference: string; business: string; pickup_area: string | null; pickup_line1: string; pickup_landmark: string | null; dropoff_area: string | null; size_class: string; priority: string; distance_m: number | null; fee: bigint; currency: string; since: Date; requested_until: Date | null; offered_as: "nearest" | "chosen" | null }[]>`
    select d.reference, case when o.slug = 'personal-sends' then p.contact_name || ' (personal send)' else o.display_name end as business, p.area as pickup_area, p.line1 as pickup_line1, p.landmark as pickup_landmark,
           x.area as dropoff_area, d.size_class, d.priority, q.distance_m, coalesce(d.rider_pay_minor, 0) as fee, d.currency, d.status_changed_at as since,
           mine.offer_expires_at as requested_until,
           case when mine.id is null then null when mine.dispatch_decision_id is null then 'chosen' else 'nearest' end as offered_as
    from logistics.deliveries d
    left join logistics.delivery_assignments mine
      on mine.delivery_id = d.id and mine.driver_id = ${rider.id} and mine.status = 'offered' and mine.offer_expires_at > now()
    join org.organizations o on o.id = d.organization_id
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    join logistics.delivery_stops x on x.delivery_id = d.id and x.kind = 'dropoff'
    left join pricing.price_quotes q on q.id = d.price_quote_id
    where d.status = 'searching_for_driver' and d.city_id = ${rider.city_id}
      and (d.required_vehicle_type is null or d.required_vehicle_type = ${rider.vehicle_type})
      -- "Not for me" hides a job for good; a job this rider handed back comes
      -- back for them too if nobody else has taken it after a while.
      and not exists (
        select 1 from logistics.delivery_assignments a
        where a.delivery_id = d.id and a.driver_id = ${rider.id}
          and (a.status = 'declined' or (a.status = 'released' and a.ended_at > now() - make_interval(mins => ${HANDED_BACK_HIDDEN_MIN}))))
      -- A rider sees their live offer, a job they previously missed (while it remains unassigned),
      -- or a job opened to everyone after the targeted waves are exhausted.
      and (mine.id is not null or
        exists (select 1 from logistics.delivery_assignments missed
                where missed.delivery_id = d.id and missed.driver_id = ${rider.id}
                  and missed.status = 'expired' and missed.release_reason = 'no_answer')
        or (
          not exists (select 1 from logistics.delivery_assignments a
                      where a.delivery_id = d.id and a.status = 'offered' and a.offer_expires_at > now())
          and exists (select 1 from logistics.dispatch_decisions x
                      where x.delivery_id = d.id and x.outcome = 'no_candidates' and x.decided_at >= d.status_changed_at)))
    order by (mine.id is not null) desc, d.priority = 'express' desc, d.status_changed_at
    limit 20`;
  return rows.map((r) => ({
    reference: r.reference,
    businessName: r.business,
    pickupArea: r.pickup_area ?? r.pickup_line1,
    pickupLandmark: r.pickup_landmark,
    dropoffArea: r.dropoff_area ?? "Drop-off shown after you accept",
    sizeClass: r.size_class,
    priority: r.priority,
    tripKm: km(r.distance_m),
    pay: { amount_minor: r.fee.toString(), currency: r.currency as CurrencyCode },
    waitingSince: r.since,
    requestedUntil: r.requested_until,
    offer: r.offered_as,
  }));
}

async function findActiveJob(driverId: string): Promise<RiderJob | null> {
  const sql = db();
  const [d] = await sql<{ id: string; reference: string; status: DeliveryStatus; business: string; size_class: string; priority: string; package_description: string | null; fee: bigint; currency: string; distance_m: number | null; pickup_attempts: number; dropoff_attempts: number; missed_reason: string | null; missed_at: Date | null; accepted_at: Date; on_way_at: Date | null; arrival_deadline_at: Date }[]>`
    select d.id, d.reference, d.status,
           (select f.reason from logistics.delivery_failures f where f.delivery_id = d.id order by f.attempt desc limit 1) as missed_reason,
           (select f.occurred_at from logistics.delivery_failures f where f.delivery_id = d.id order by f.attempt desc limit 1) as missed_at,
           case when o.slug = 'personal-sends' then (select ps.contact_name from logistics.delivery_stops ps where ps.delivery_id = d.id and ps.kind = 'pickup') || ' (personal send)'
                else o.display_name end as business, d.size_class, d.priority, r.package_description,
           coalesce(d.rider_pay_minor, 0) as fee, d.currency, q.distance_m, coalesce(c.pickup_attempts, 0)::int as pickup_attempts,
           coalesce(c.dropoff_attempts, 0)::int as dropoff_attempts,
           a.accepted_at, a.on_way_at, (a.accepted_at + interval '10 minutes') as arrival_deadline_at
    from logistics.deliveries d
    join org.organizations o on o.id = d.organization_id
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    left join pricing.price_quotes q on q.id = d.price_quote_id
    left join logistics.delivery_codes c on c.delivery_id = d.id
    join logistics.delivery_assignments a on a.delivery_id = d.id and a.driver_id = ${driverId} and a.status = 'accepted'
    where d.assigned_driver_id = ${driverId} and d.status in ${sql(ACTIVE)}
    order by d.status_changed_at limit 1`;
  if (!d) return null;
  const stops = await sql<(Stop & { kind: string })[]>`
    select kind, contact_name as name, contact_phone_e164 as phone, line1, area, landmark, instructions,
           extensions.st_y(point) as latitude, extensions.st_x(point) as longitude
    from logistics.delivery_stops where delivery_id = ${d.id}`;
  const pickup = stops.find((s) => s.kind === "pickup");
  const dropoff = stops.find((s) => s.kind === "dropoff");
  if (!pickup || !dropoff) throw new AppError("internal", "delivery.stops_missing", "This job is missing an address. Contact Dehlivar.");
  const strip = ({ kind: _kind, ...s }: Stop & { kind: string }): Stop => s;
  // Which code the rider enters next: the delivery code (with the package), or the pickup code (before collecting, and when returning).
  const collected = d.status === "picked_up" || d.status === "in_transit" || d.status === "failed";
  const returnAt = d.missed_reason && d.missed_at ? returnAllowedAt(d.missed_reason, d.missed_at) : null;
  return {
    reference: d.reference,
    status: d.status,
    acceptedAt: d.accepted_at,
    onWayAt: d.on_way_at,
    arrivalDeadlineAt: d.arrival_deadline_at,
    businessName: d.business,
    sizeClass: d.size_class,
    priority: d.priority,
    packageDescription: d.package_description,
    pay: { amount_minor: d.fee.toString(), currency: d.currency as CurrencyCode },
    tripKm: km(d.distance_m),
    codeAttemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - (collected ? d.dropoff_attempts : d.pickup_attempts)),
    pickup: strip(pickup),
    dropoff: strip(dropoff),
    missed:
      (d.status === "failed" || d.status === "returning") && d.missed_reason && returnAt
        ? { reason: MISSED_REASONS[d.missed_reason as MissedReason] ?? d.missed_reason, returnAt, canReturnNow: returnAt.getTime() <= Date.now() }
        : null,
  };
}

// ----------------------------------------------------------------- actions

/** Take a job offered to you, or an open one. The first rider to accept gets it; everyone else is told it has gone. */
export async function acceptJob(actor: Actor, reference: string, requestId: string): Promise<void> {
  authorize(actor, "driver.jobs.accept");
  const driverId = requireRiderId(actor);
  await withTransaction({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    // Lock the rider first, then the job, so two taps cannot take two jobs.
    const rider = await loadRider(tx, driverId, true);
    assertApproved(rider);
    if (!rider.profile_photo_path) throw new AppError("forbidden", "rider.photo_required", "Upload your profile photo before accepting a job.");
    if (rider.availability !== "online") throw ConflictError("rider.offline", "Go online to take jobs.");
    const d = await lockDelivery(tx, reference);
    if (d.assigned_driver_id === driverId && ACTIVE.includes(d.status)) return; // pressed twice: already yours
    const [{ active } = { active: 0 }] = await tx<{ active: number }[]>`
      select count(*)::int as active from logistics.deliveries where assigned_driver_id = ${driverId} and status in ${tx(ACTIVE)}`;
    if (active >= MAX_ACTIVE_JOBS) throw ConflictError("rider.busy", "Finish your current job before taking another.");
    if (d.status !== "searching_for_driver") throw ConflictError("job.taken", "Sorry, another rider has already taken this job.");
    const [details] = await tx<{ city_id: string; required_vehicle_type: string | null }[]>`
      select city_id, required_vehicle_type from logistics.deliveries where id = ${d.id}`;
    if (details!.city_id !== rider.city_id || (details!.required_vehicle_type && details!.required_vehicle_type !== rider.vehicle_type)) {
      throw ForbiddenError("job.not_for_rider");
    }
    // While the job is being offered to particular riders (the nearest few, or the one the sender chose), only they can take it.
    const held = await tx<{ driver_id: string; auto: boolean }[]>`
      select driver_id, dispatch_decision_id is not null as auto from logistics.delivery_assignments
      where delivery_id = ${d.id} and status = 'offered' and offer_expires_at > now()`;
    const mine = held.find((h) => h.driver_id === driverId);
    const [missedThisJob] = await tx`
      select 1 from logistics.delivery_assignments
      where delivery_id = ${d.id} and driver_id = ${driverId}
        and status = 'expired' and release_reason = 'no_answer'
      limit 1`;
    if (held.length > 0 && !mine && !missedThisJob) {
      throw ConflictError("job.held", "This job is being offered to other riders right now. It comes to you if they don't take it.");
    }
    const strategy = !mine ? "rider_claims_open_job" : mine.auto ? "balanced_rider_score" : "chosen_by_sender";
    const why = !mine ? "first rider to accept" : mine.auto ? "one of the highest-ranked riders, first to accept" : "the sender chose this rider";
    // Every offer for this job is now finished: answered by this acceptance, or the job has gone to someone else.
    await tx`
      update logistics.delivery_assignments set status = 'expired', responded_at = now(), release_reason = 'job_taken'
      where delivery_id = ${d.id} and status = 'offered'`;

    const [decision] = await tx<{ id: string }[]>`
      insert into logistics.dispatch_decisions (delivery_id, strategy, strategy_version, candidates, chosen_driver_id, outcome)
      values (${d.id}, ${strategy}, 1, ${tx.json([{ driverId, reason: why }])}, ${driverId}, 'offered')
      returning id`;
    await tx`
      insert into logistics.delivery_assignments
        (delivery_id, organization_id, driver_id, vehicle_id, status, offered_at, offer_expires_at, responded_at, dispatch_decision_id, accepted_at, arrival_deadline_at)
      values (${d.id}, ${d.organization_id}, ${driverId}, ${rider.vehicle_id}, 'accepted', now(), now() + interval '1 minute', now(), ${decision!.id}, now(), now() + interval '10 minutes')`;
    await transition(tx, d.id, "assign", { status: "assigned", assignedDriverId: driverId, assignedVehicleId: rider.vehicle_id });

    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.accepted", resourceType: "delivery", resourceId: d.id, after: { driverId } });
    const eventId = await emitEvent(tx, { type: "delivery.assigned", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference, driverId } });
    await pushDeliveryStage(tx, d.id, "assigned", eventId);
  });
}

/** Mark the rider as travelling to pickup. GPS never blocks arrival confirmation. */
export async function markRiderOnWay(actor: Actor, reference: string, requestId: string): Promise<void> {
  const driverId = requireRiderId(actor);
  await withTransaction({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockDelivery(tx, reference);
    authorize(actor, "deliveries.update_status", { assignedDriverId: d.assigned_driver_id ?? "none" });
    if (d.assigned_driver_id !== driverId || d.status !== "assigned") throw NotFoundError("delivery");
    const [assignment] = await tx`
      update logistics.delivery_assignments set on_way_at = coalesce(on_way_at, now())
      where delivery_id = ${d.id} and driver_id = ${driverId} and status = 'accepted' returning on_way_at`;
    if (!assignment) throw NotFoundError("delivery");
    await tx`insert into logistics.delivery_events (delivery_id, organization_id, kind, actor_type, actor_id, detail)
      values (${d.id}, ${d.organization_id}, 'driver_on_way', 'driver', ${driverId}, 'Rider marked themselves as on the way')`;
    const eventId = await emitEvent(tx, { type: "delivery.rider_on_way", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference, onWayAt: assignment.on_way_at } });
    const [recipient] = await tx<{ user_id: string | null }[]>`
      select coalesce(c.user_id, request.requested_by_user_id) as user_id
      from logistics.deliveries d
      left join commerce.fulfillments f on f.id = d.fulfillment_id
      left join commerce.orders o on o.id = f.order_id
      left join identity.customers c on c.id = o.customer_id
      left join logistics.delivery_requests request on request.id = d.delivery_request_id
      where d.id = ${d.id}`;
    if (recipient?.user_id) await queuePush(tx, { userIds: [recipient.user_id], template: "delivery.rider_on_way", sourceEventId: eventId, message: { title: "Your rider is on the way", body: "Your rider has started travelling to the pickup. You can message them in the delivery chat.", url: "/" } });
  });
}

/** Customer can request a replacement rider after 10 minutes, before pickup. */
export async function requestRiderReassignment(actor: Actor, reference: string, requestId: string): Promise<void> {
  authorize(actor, "customer.deliveries.track");
  if (!actor.customerId) throw new AppError("forbidden", "order.not_customer", "Sign in with a customer account.");
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const d = await lockDelivery(tx, reference);
    const [owner] = await tx<{ customer_id: string; user_id: string; driver_user_id: string; accepted_at: Date | null; on_way_at: Date | null }[]>`
      select o.customer_id, c.user_id, rider.user_id as driver_user_id, a.accepted_at, a.on_way_at
      from logistics.deliveries d join commerce.fulfillments f on f.id = d.fulfillment_id
      join commerce.orders o on o.id = f.order_id join identity.customers c on c.id = o.customer_id
      join logistics.delivery_assignments a on a.delivery_id = d.id and a.status = 'accepted'
      join fleet.drivers rider on rider.id = a.driver_id where d.id = ${d.id}`;
    if (!owner || owner.customer_id !== actor.customerId) throw NotFoundError("delivery");
    if (d.status !== "assigned") throw ConflictError("delivery.reassignment_unavailable", "The rider has already reached the pickup or the package has been collected. A replacement is no longer available.");
    if (owner.accepted_at && owner.accepted_at.getTime() > Date.now() - 10 * 60_000) throw ConflictError("delivery.reassignment_too_soon", "Please give the rider up to 10 minutes to start the journey. You can request another rider after that.");
    const driverId = d.assigned_driver_id;
    if (!driverId) throw ConflictError("delivery.no_assigned_rider", "There isn't a rider to replace.");
    await tx`update logistics.delivery_assignments set status = 'released', ended_at = now(), release_reason = 'customer_reassignment' where delivery_id = ${d.id} and driver_id = ${driverId} and status = 'accepted'`;
    await transition(tx, d.id, "unassign", { status: "searching_for_driver", assignedDriverId: null, assignedVehicleId: null }, "customer_reassignment");
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.customer_requested_reassignment", resourceType: "delivery", resourceId: d.id, before: { driverId, onWayAt: owner.on_way_at }, after: { status: "searching_for_driver" } });
    const eventId = await emitEvent(tx, { type: "delivery.customer_requested_reassignment", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference, previousDriverId: driverId } });
    await queuePush(tx, { userIds: [owner.user_id], template: "delivery.rider_reassigned", sourceEventId: eventId, message: { title: "Finding another rider", body: "We've released the previous rider and are looking for another rider for your order.", url: "/" } });
    await queuePush(tx, { userIds: [owner.driver_user_id], template: "rider.job_reassigned", sourceEventId: eventId, message: { title: "This job has been reassigned", body: "The customer requested another rider. This delivery is no longer assigned to you.", url: "/rider" } });
    await offerToNearest(tx, d.id);
  });
}

async function lockOwnJob(tx: Tx, actor: Actor, reference: string): Promise<Locked> {
  const driverId = requireRiderId(actor);
  const d = await lockDelivery(tx, reference);
  authorize(actor, "deliveries.update_status", { assignedDriverId: d.assigned_driver_id ?? "none" });
  if (d.assigned_driver_id !== driverId) throw NotFoundError("delivery");
  return d;
}

export async function arriveAtPickup(actor: Actor, reference: string, requestId: string): Promise<void> {
  await withTransaction({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockOwnJob(tx, actor, reference);
    if (d.status === "at_pickup") return;
    if (d.status !== "assigned") throw ConflictError("job.wrong_step", "This job has already moved past pickup.");
    await tx`update logistics.delivery_stops set arrived_at = coalesce(arrived_at, now()) where delivery_id = ${d.id} and kind = 'pickup'`;
    await transition(tx, d.id, "arrive_at_pickup", { status: "at_pickup" });
    const eventId = await emitEvent(tx, { type: "delivery.rider_at_pickup", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference } });
    const [recipient] = await tx<{ user_id: string | null }[]>`
      select coalesce(c.user_id, request.requested_by_user_id) as user_id
      from logistics.deliveries delivery
      left join commerce.fulfillments f on f.id = delivery.fulfillment_id
      left join commerce.orders o on o.id = f.order_id
      left join identity.customers c on c.id = o.customer_id
      left join logistics.delivery_requests request on request.id = delivery.delivery_request_id
      where delivery.id = ${d.id}`;
    if (recipient?.user_id) await queuePush(tx, {
      userIds: [recipient.user_id],
      template: "delivery.rider_at_pickup",
      sourceEventId: eventId,
      message: { title: "Your rider has arrived", body: "Your rider has reached the pickup location.", url: "/" },
    });
  });
}

type CodeResult = { ok: true } | { ok: false; attemptsLeft: number };

function codeError(result: { ok: false; attemptsLeft: number }, who: string): never {
  if (result.attemptsLeft <= 0) {
    throw new AppError("forbidden", "job.code_locked", "Too many wrong codes. This job is locked for safety. Call Dehlivar to continue.");
  }
  throw ValidationError("job.wrong_code", `That code is not right. Ask ${who} to check it. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? "try" : "tries"} left.`, [
    { field: "code", issue: "Wrong code." },
  ]);
}

/** Collect the package: the business gives the rider its pickup code. */
export async function confirmPickup(actor: Actor, reference: string, code: string, requestId: string): Promise<void> {
  const result = await withTransaction<CodeResult>({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockOwnJob(tx, actor, reference);
    if (d.status === "picked_up" || d.status === "in_transit") return { ok: true };
    if (d.status !== "at_pickup") throw ConflictError("job.arrival_required", "Tap \"I have arrived at pickup\" before entering the pickup code.");
    const [c] = await tx<{ pickup_code: string; pickup_attempts: number }[]>`
      select pickup_code, pickup_attempts from logistics.delivery_codes where delivery_id = ${d.id} for update`;
    if (!c) throw new AppError("internal", "job.code_missing", "This job has no pickup code. Call Dehlivar.");
    if (c.pickup_attempts >= MAX_CODE_ATTEMPTS) return { ok: false, attemptsLeft: 0 };
    if (c.pickup_code !== code) {
      await tx`update logistics.delivery_codes set pickup_attempts = pickup_attempts + 1 where delivery_id = ${d.id}`;
      return { ok: false, attemptsLeft: MAX_CODE_ATTEMPTS - c.pickup_attempts - 1 };
    }
    await tx`update logistics.delivery_stops set arrived_at = coalesce(arrived_at, now()), completed_at = now() where delivery_id = ${d.id} and kind = 'pickup'`;
    await transition(tx, d.id, "pick_up", { status: "picked_up" });
    await transition(tx, d.id, "start_transit", { status: "in_transit" });
    await onOrderPickedUp(tx, d.id);
    const eventId = await emitEvent(tx, { type: "delivery.picked_up", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference } });
    await notifyPickedUp(tx, d.id, eventId);
    await pushDeliveryStage(tx, d.id, "picked_up", eventId);
    return { ok: true };
  });
  if (!result.ok) codeError(result, "the business");
}

/** Hand over the package: the recipient tells the rider the delivery code. */
/** Returns what the rider earned for the job. */
export async function confirmDropoff(actor: Actor, reference: string, code: string, requestId: string): Promise<{ pay: MoneyDto | null }> {
  const driverId = requireRiderId(actor);
  const result = await withTransaction<CodeResult>({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockOwnJob(tx, actor, reference);
    if (d.status === "delivered") return { ok: true };
    if (d.status !== "picked_up" && d.status !== "in_transit" && d.status !== "failed") throw ConflictError("job.wrong_step", "Collect the package with the pickup code first.");
    const [c] = await tx<{ dropoff_code: string; dropoff_attempts: number }[]>`
      select dropoff_code, dropoff_attempts from logistics.delivery_codes where delivery_id = ${d.id} for update`;
    if (!c) throw new AppError("internal", "job.code_missing", "This job has no delivery code. Call Dehlivar.");
    if (c.dropoff_attempts >= MAX_CODE_ATTEMPTS) return { ok: false, attemptsLeft: 0 };
    if (c.dropoff_code !== code) {
      await tx`update logistics.delivery_codes set dropoff_attempts = dropoff_attempts + 1 where delivery_id = ${d.id}`;
      return { ok: false, attemptsLeft: MAX_CODE_ATTEMPTS - c.dropoff_attempts - 1 };
    }
    const [stop] = await tx<{ name: string }[]>`
      update logistics.delivery_stops set arrived_at = coalesce(arrived_at, now()), completed_at = now()
      where delivery_id = ${d.id} and kind = 'dropoff' returning contact_name as name`;
    await tx`
      insert into logistics.proof_of_delivery (delivery_id, organization_id, method, otp_verified, recipient_name, captured_by_driver_id)
      values (${d.id}, ${d.organization_id}, 'otp', true, ${stop?.name ?? null}, ${driverId})`;
    await tx`
      update logistics.delivery_assignments set status = 'completed', ended_at = now()
      where delivery_id = ${d.id} and driver_id = ${driverId} and status = 'accepted'`;
    // The receiver turned up while the rider was waiting for them.
    if (d.status === "failed") await transition(tx, d.id, "retry", { status: "in_transit" }, "receiver_arrived");
    await transition(tx, d.id, "deliver", { status: "delivered" });
    await onOrderDelivered(tx, d.id);
    const [pay] = await tx<{ pay: bigint | null; currency: string }[]>`select rider_pay_minor as pay, currency from logistics.deliveries where id = ${d.id}`;
    if (pay?.pay) await recordRiderEarning(tx, { deliveryId: d.id, driverId, pay: money(pay.pay, pay.currency as CurrencyCode) });
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.delivered", resourceType: "delivery", resourceId: d.id, after: { proof: "otp" } });
    const eventId = await emitEvent(tx, { type: "delivery.delivered", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference } });
    await pushDeliveryStage(tx, d.id, "delivered", eventId);
    return { ok: true };
  });
  if (!result.ok) codeError(result, "the customer");
  const [row] = await db()<{ pay: bigint | null; currency: string }[]>`
    select rider_pay_minor as pay, currency from logistics.deliveries where reference = ${reference} and assigned_driver_id = ${driverId}`;
  return { pay: row?.pay != null ? { amount_minor: row.pay.toString(), currency: row.currency as CurrencyCode } : null };
}

/**
 * Replace the currently required handover code after the rider reaches the
 * attempt limit. Pickup codes go to the sender/business; drop-off codes go
 * to the customer. The delivery remains assigned and in its current state.
 */
export async function requestFreshVerificationCode(actor: Actor, reference: string, requestId: string): Promise<void> {
  const driverId = requireRiderId(actor);
  await withTransaction({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockOwnJob(tx, actor, reference);
    const pickupStage = d.status === "assigned" || d.status === "at_pickup" || d.status === "returning";
    const dropoffStage = d.status === "picked_up" || d.status === "in_transit" || d.status === "failed";
    if (!pickupStage && !dropoffStage) {
      throw ConflictError("job.code_recovery_wrong_step", "A replacement code isn't available at this delivery stage.");
    }

    const [codes] = await tx<{ pickup_code: string; pickup_attempts: number; dropoff_code: string; dropoff_attempts: number }[]>`
      select pickup_code, pickup_attempts, dropoff_code, dropoff_attempts
      from logistics.delivery_codes where delivery_id = ${d.id} for update`;
    if (!codes) throw new AppError("internal", "job.code_missing", "This job has no verification code. Contact Dehlivar.");
    const attempts = pickupStage ? codes.pickup_attempts : codes.dropoff_attempts;
    if (attempts < MAX_CODE_ATTEMPTS) {
      throw ConflictError("job.code_not_locked", "This verification code isn't locked. Ask the recipient to check the code they have.");
    }

    // Database-backed limits apply across every app instance and rider session.
    // Errors roll back both reservations and any code change.
    const [hourly] = await tx<{ request_count: number }[]>`
      insert into platform.rate_limit_buckets (scope, subject_id, window_started_at, request_count, expires_at)
      values ('delivery_code_resend_hourly', ${d.id}, now(), 1, now() + interval '1 hour')
      on conflict (scope, subject_id) do update
        set window_started_at = case when platform.rate_limit_buckets.expires_at <= now() then now() else platform.rate_limit_buckets.window_started_at end,
            request_count = case when platform.rate_limit_buckets.expires_at <= now() then 1 else platform.rate_limit_buckets.request_count + 1 end,
            expires_at = case when platform.rate_limit_buckets.expires_at <= now() then now() + interval '1 hour' else platform.rate_limit_buckets.expires_at end
      returning request_count`;
    if ((hourly?.request_count ?? 0) > 3) {
      throw ConflictError("job.code_resend_limit", "You've requested several replacement codes. Please wait before trying again.");
    }

    const [cooldown] = await tx<{ subject_id: string }[]>`
      insert into platform.rate_limit_buckets (scope, subject_id, window_started_at, request_count, expires_at)
      values ('delivery_code_resend_cooldown', ${d.id}, now(), 1, now() + interval '60 seconds')
      on conflict (scope, subject_id) do update
        set window_started_at = now(), request_count = 1, expires_at = now() + interval '60 seconds'
      where platform.rate_limit_buckets.expires_at <= now()
      returning subject_id`;
    if (!cooldown) throw ConflictError("job.code_resend_cooldown", "Please wait 60 seconds before requesting another code.");

    const newCode = newHandoverCode();
    if (pickupStage) {
      let distinctCode = newCode;
      while (distinctCode === codes.dropoff_code) distinctCode = newHandoverCode();
      await tx`update logistics.delivery_codes set pickup_code = ${distinctCode}, pickup_attempts = 0 where delivery_id = ${d.id}`;
    } else {
      let distinctCode = newCode;
      while (distinctCode === codes.pickup_code) distinctCode = newHandoverCode();
      await tx`update logistics.delivery_codes set dropoff_code = ${distinctCode}, dropoff_attempts = 0 where delivery_id = ${d.id}`;
    }

    const [recipient] = pickupStage
      ? await tx<{ phone: string | null; organization_id: string }[]>`
          select case when o.slug = 'personal-sends' then p.contact_phone_e164 else coalesce(b.phone_e164, o.contact_phone_e164) end as phone,
                 d.organization_id
          from logistics.deliveries d join org.organizations o on o.id = d.organization_id
          join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
          left join org.vendor_branches b on b.id = d.pickup_branch_id
          where d.id = ${d.id}`
      : await tx<{ phone: string | null; organization_id: string }[]>`
          select s.contact_phone_e164 as phone, d.organization_id
          from logistics.deliveries d
          join logistics.delivery_stops s on s.delivery_id = d.id and s.kind = 'dropoff'
          where d.id = ${d.id}`;
    if (!recipient?.phone) {
      throw new AppError("conflict", "job.verification_recipient_phone_missing", "We can't text the person who needs the new code. Contact Dehlivar for help.");
    }

    const eventId = await emitEvent(tx, {
      type: pickupStage ? "delivery.pickup_code_reissued" : "delivery.dropoff_code_reissued",
      aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id,
      payload: { reference, stage: pickupStage ? "pickup" : "dropoff", requestedByDriverId: driverId },
    });
    await queueSms(tx, {
      template: pickupStage ? "delivery.pickup_code_reissued" : "delivery.customer_on_the_way",
      phone: recipient.phone, organizationId: recipient.organization_id, sourceEventId: eventId,
      variables: { deliveryId: d.id },
    });
    await recordAudit(tx, {
      actorId: actor.userId, actorType: "driver", organizationId: d.organization_id,
      action: pickupStage ? "delivery.pickup_code_reissued_by_rider" : "delivery.dropoff_code_reissued_by_rider",
      resourceType: "delivery", resourceId: d.id,
      before: { stage: pickupStage ? "pickup" : "dropoff", attempts },
      after: { attempts: 0, notificationQueued: true },
    });
  });
}
// ------------------------------------------------- couldn't deliver: return

/**
 * The rider is at the drop-off with the package but can't hand it over. The
 * job waits a few minutes (the receiver can still come and give the code, and
 * the sender is told to call them); then the rider takes it back.
 */
export async function reportCantDeliver(
  actor: Actor,
  reference: string,
  input: { reason: string; calls: number; note: string | null },
  requestId: string,
): Promise<void> {
  const driverId = requireRiderId(actor);
  if (!(input.reason in MISSED_REASONS)) throw ValidationError("job.missed_reason", "Choose what happened.", [{ field: "reason", issue: "Required." }]);
  const calls = Number.isInteger(input.calls) ? Math.min(Math.max(input.calls, 0), 20) : 0;
  const note = input.note?.trim().slice(0, 300) || null;
  if (input.reason === "recipient_unreachable" && calls < 2) {
    throw ValidationError("job.call_first", "Call the receiver at least twice first. Their number is on this job.", [{ field: "calls", issue: "Call at least twice." }]);
  }
  if (input.reason === "other" && !note) throw ValidationError("job.missed_note", "Say briefly what happened.", [{ field: "note", issue: "Required." }]);
  await withTransaction({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockOwnJob(tx, actor, reference);
    if (d.status === "failed") return; // pressed twice
    if (d.status !== "picked_up" && d.status !== "in_transit") throw ConflictError("job.wrong_step", "You can only do this once you have the package.");
    const [{ attempts } = { attempts: 0 }] = await tx<{ attempts: number }[]>`select attempt_count::int as attempts from logistics.deliveries where id = ${d.id}`;
    if (attempts >= 3) throw ConflictError("job.too_many_attempts", "This package has had several tries. Call Dehlivar.");
    // Where the rider was (their latest position in the last 10 minutes), in case Dehlivar needs to check.
    await tx`
      insert into logistics.delivery_failures (delivery_id, organization_id, attempt, reason, details, call_attempts, point, driver_id)
      values (${d.id}, ${d.organization_id}, ${attempts + 1}, ${input.reason}, ${note}, ${calls},
              (select p.point from fleet.driver_positions p where p.driver_id = ${driverId} and p.recorded_at > now() - interval '10 minutes'),
              ${driverId})`;
    await transition(tx, d.id, "fail_attempt", { status: "failed" }, input.reason);
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.missed", resourceType: "delivery", resourceId: d.id, after: { reason: input.reason, calls } });
    const eventId = await emitEvent(tx, { type: "delivery.failed_attempt", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference, reason: input.reason } });
    await pushDeliveryStage(tx, d.id, "missed", eventId);
  });
}

/** After the wait, the rider takes the package back to where they collected it. */
export async function startReturn(actor: Actor, reference: string, requestId: string): Promise<void> {
  await withTransaction({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockOwnJob(tx, actor, reference);
    if (d.status === "returning") return; // pressed twice
    if (d.status !== "failed") throw ConflictError("job.wrong_step", "This job isn't waiting to go back.");
    const [f] = await tx<{ reason: string; at: Date }[]>`
      select reason, occurred_at as at from logistics.delivery_failures where delivery_id = ${d.id} order by attempt desc limit 1`;
    const from = f ? returnAllowedAt(f.reason, f.at) : new Date(0);
    if (from.getTime() > Date.now()) {
      const mins = Math.ceil((from.getTime() - Date.now()) / 60_000);
      throw ConflictError("job.wait_first", `Please wait ${mins} more ${mins === 1 ? "minute" : "minutes"} for the receiver. The sender has been told you're there.`);
    }
    await transition(tx, d.id, "start_return", { status: "returning" });
    const eventId = await emitEvent(tx, { type: "delivery.returning", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference } });
    await pushDeliveryStage(tx, d.id, "returning", eventId);
  });
}

/**
 * Back where it was collected: the sender (or shop) gives the rider the same
 * pickup code again. The rider is paid for the trip as usual; a shop order is
 * cancelled and the customer gets the item money back.
 */
export async function confirmReturn(actor: Actor, reference: string, code: string, requestId: string): Promise<void> {
  const driverId = requireRiderId(actor);
  let refund: Awaited<ReturnType<typeof onOrderReturned>> = null;
  const result = await withTransaction<CodeResult>({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockOwnJob(tx, actor, reference);
    if (d.status === "returned") return { ok: true };
    if (d.status !== "returning") throw ConflictError("job.wrong_step", "Start taking it back first.");
    const [c] = await tx<{ pickup_code: string; pickup_attempts: number }[]>`
      select pickup_code, pickup_attempts from logistics.delivery_codes where delivery_id = ${d.id} for update`;
    if (!c) throw new AppError("internal", "job.code_missing", "This job has no pickup code. Call Dehlivar.");
    if (c.pickup_attempts >= MAX_CODE_ATTEMPTS) return { ok: false, attemptsLeft: 0 };
    if (c.pickup_code !== code) {
      await tx`update logistics.delivery_codes set pickup_attempts = pickup_attempts + 1 where delivery_id = ${d.id}`;
      return { ok: false, attemptsLeft: MAX_CODE_ATTEMPTS - c.pickup_attempts - 1 };
    }
    await tx`
      update logistics.delivery_assignments set status = 'completed', ended_at = now()
      where delivery_id = ${d.id} and driver_id = ${driverId} and status = 'accepted'`;
    await transition(tx, d.id, "complete_return", { status: "returned" });
    const [f] = await tx<{ reason: string }[]>`select reason from logistics.delivery_failures where delivery_id = ${d.id} order by attempt desc limit 1`;
    const why = MISSED_REASONS[(f?.reason ?? "other") as MissedReason] ?? "it couldn't be delivered";
    refund = await onOrderReturned(tx, d.id, actor.userId, why);
    const [pay] = await tx<{ pay: bigint | null; currency: string }[]>`select rider_pay_minor as pay, currency from logistics.deliveries where id = ${d.id}`;
    if (pay?.pay) await recordRiderEarning(tx, { deliveryId: d.id, driverId, pay: money(pay.pay, pay.currency as CurrencyCode) });
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.returned", resourceType: "delivery", resourceId: d.id });
    const eventId = await emitEvent(tx, { type: "delivery.returned", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference } });
    await pushDeliveryStage(tx, d.id, "returned", eventId);
    return { ok: true };
  });
  if (!result.ok) codeError(result, "the sender");
  // Sent to Paystack only after the change is saved (no connection held while waiting).
  await sendRefundAfterCancel(refund, requestId);
}

/** "Not for me": hide an open job from this rider. It stays open for everyone else. */
export async function declineJob(actor: Actor, reference: string, requestId: string): Promise<void> {
  authorize(actor, "driver.jobs.accept");
  const driverId = requireRiderId(actor);
  await withTransaction({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockDelivery(tx, reference);
    if (d.status !== "searching_for_driver") return; // already taken or gone: nothing to hide
    // Saying no to an offer: the job moves straight on to the next riders. If the
    // sender chose this rider themselves, they are told.
    const asked = await tx<{ id: string; auto: boolean }[]>`
      update logistics.delivery_assignments set status = 'declined', responded_at = now()
      where delivery_id = ${d.id} and driver_id = ${driverId} and status = 'offered'
      returning id, dispatch_decision_id is not null as auto`;
    if (asked.length > 0) {
      if (asked.some((a) => !a.auto)) {
        const eventId = await emitEvent(tx, { type: "delivery.rider_request_declined", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference } });
        await pushDeliveryStage(tx, d.id, "request_declined", eventId);
      }
      await offerToNearest(tx, d.id);
      return;
    }
    const [already] = await tx`
      select 1 from logistics.delivery_assignments where delivery_id = ${d.id} and driver_id = ${driverId} and status in ('declined', 'released')`;
    if (already) return;
    await tx`
      insert into logistics.delivery_assignments (delivery_id, organization_id, driver_id, status, offered_at, offer_expires_at, responded_at)
      values (${d.id}, ${d.organization_id}, ${driverId}, 'declined', now(), now() + interval '1 second', now())`;
  });
}

/** A rider who hands a job back doesn't see it again for this many minutes. */
export const HANDED_BACK_HIDDEN_MIN = 15;

export const RELEASE_REASONS = {
  cannot_reach_pickup: "I can't get to the pickup",
  vehicle_problem: "Problem with my motorcycle",
  package_not_ready: "The package isn't ready",
  package_too_big: "The package is too big for my vehicle",
  other: "Another reason",
} as const;
export type ReleaseReason = keyof typeof RELEASE_REASONS;

/** Why a job left the rider, in plain words: their own reason, or what Dehlivar or the customer did. */
const SYSTEM_RELEASES: Record<string, string> = {
  arrival_timeout: "Didn't reach the pickup in time, so it went to another rider",
  customer_reassignment: "The customer asked for another rider",
  released_by_admin: "Moved to another rider by Dehlivar",
};
export function releaseReasonLabel(reason: string | null): string | null {
  if (!reason) return null;
  if (reason in RELEASE_REASONS) return RELEASE_REASONS[reason as ReleaseReason];
  return SYSTEM_RELEASES[reason] ?? null;
}

/** Hand a job back before pickup, so another rider can take it. */
export async function releaseJob(actor: Actor, reference: string, reason: ReleaseReason, requestId: string): Promise<void> {
  const driverId = requireRiderId(actor);
  if (!(reason in RELEASE_REASONS)) throw ValidationError("job.release_reason", "Choose a reason.");
  await withTransaction({ actorId: actor.userId, actorType: "driver", requestId }, async (tx) => {
    const d = await lockOwnJob(tx, actor, reference);
    if (d.status !== "assigned" && d.status !== "at_pickup") {
      throw ConflictError("job.cannot_release", "You have already collected this package. Deliver it, or call Dehlivar for help.");
    }
    await tx`
      update logistics.delivery_assignments set status = 'released', ended_at = now(), release_reason = ${reason}
      where delivery_id = ${d.id} and driver_id = ${driverId} and status = 'accepted'`;
    await tx`update logistics.delivery_stops set arrived_at = null where delivery_id = ${d.id} and kind = 'pickup'`;
    await transition(tx, d.id, "unassign", { status: "searching_for_driver", assignedDriverId: null, assignedVehicleId: null }, reason);
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.released", resourceType: "delivery", resourceId: d.id, after: { driverId, reason } });
    await emitEvent(tx, { type: "delivery.unassigned", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference, reason } });
    // Straight back to the nearest free riders.
    await offerToNearest(tx, d.id);
  });
}

// ------------------------------------------------------- business actions

/** A business cancels a delivery that has not been collected yet. */
export async function cancelDelivery(actor: Actor, organizationId: string, reference: string, requestId: string): Promise<void> {
  const refund = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const d = await lockDelivery(tx, reference);
    if (d.organization_id !== organizationId) throw NotFoundError("delivery");
    const [branch] = await tx<{ branch_id: string | null }[]>`select pickup_branch_id as branch_id from logistics.deliveries where id = ${d.id}`;
    authorize(actor, "deliveries.cancel", { organizationId, branchId: branch?.branch_id ?? null });
    if (d.status === "cancelled") return null;
    if (!["pending", "searching_for_driver", "assigned", "at_pickup"].includes(d.status)) {
      throw ConflictError("delivery.cannot_cancel", "The rider has already collected this package, so it can't be cancelled. Call Dehlivar.");
    }
    await tx`
      update logistics.delivery_assignments set status = 'cancelled', ended_at = now(), responded_at = coalesce(responded_at, now())
      where delivery_id = ${d.id} and status in ('accepted', 'offered')`;
    await transition(tx, d.id, "cancel", { status: "cancelled" }, "cancelled_by_business");
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "delivery.cancelled", resourceType: "delivery", resourceId: d.id, before: { status: d.status } });
    const eventId = await emitEvent(tx, { type: "delivery.cancelled", aggregateType: "delivery", aggregateId: d.id, organizationId, payload: { reference } });
    await pushRiderJobCancelled(tx, d.id, "business", eventId);
    // A shop order's delivery: the customer is told (the business itself pressed cancel).
    const [forOrder] = await tx<{ yes: boolean }[]>`select fulfillment_id is not null as yes from logistics.deliveries where id = ${d.id}`;
    if (forOrder?.yes) await pushDeliveryStage(tx, d.id, "cancelled", eventId);
    // A paid delivery is refunded in full.
    return settleOnCancel(tx, d.id, actor.userId, "Cancelled by the business before pickup");
  });
  await sendRefundAfterCancel(refund, requestId);
}

// ----------------------------------------------------------------- history

export type RiderHistoryItem = {
  reference: string;
  takenAt: Date;
  finishedAt: Date | null;
  businessName: string;
  pickupArea: string;
  dropoffArea: string;
  outcome: "delivered" | "returned" | "in_progress" | "handed_back" | "cancelled";
  releaseReason: string | null;
  pay: MoneyDto | null;
};

/** Every job this rider took (not the ones they skipped), newest first. */
export async function getRiderHistory(actor: Actor, limit = 200): Promise<RiderHistoryItem[]> {
  authorize(actor, "driver.jobs.view");
  const driverId = requireRiderId(actor);
  const rows = await db()<{
    reference: string;
    taken_at: Date;
    ended_at: Date | null;
    assignment_status: string;
    release_reason: string | null;
    delivery_status: string;
    business: string;
    pickup_area: string;
    dropoff_area: string;
    pay: bigint | null;
    currency: string;
  }[]>`
    select d.reference, coalesce(a.responded_at, a.offered_at) as taken_at, a.ended_at, a.status as assignment_status, a.release_reason,
           d.status as delivery_status, case when o.slug = 'personal-sends' then p.contact_name || ' (personal send)' else o.display_name end as business,
           coalesce(p.area, p.line1) as pickup_area, coalesce(x.area, x.line1) as dropoff_area, d.rider_pay_minor as pay, d.currency
    from logistics.delivery_assignments a
    join logistics.deliveries d on d.id = a.delivery_id
    join org.organizations o on o.id = d.organization_id
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    join logistics.delivery_stops x on x.delivery_id = d.id and x.kind = 'dropoff'
    where a.driver_id = ${driverId} and a.status in ('accepted', 'completed', 'released', 'cancelled')
    order by coalesce(a.responded_at, a.offered_at) desc
    limit ${limit}`;
  return rows.map((r) => {
    const outcome: RiderHistoryItem["outcome"] =
      r.assignment_status === "completed" ? (r.delivery_status === "returned" ? "returned" : "delivered")
        : r.assignment_status === "released" ? "handed_back" : r.assignment_status === "cancelled" ? "cancelled" : "in_progress";
    return {
      reference: r.reference,
      takenAt: r.taken_at,
      finishedAt: r.ended_at,
      businessName: r.business,
      pickupArea: r.pickup_area,
      dropoffArea: r.dropoff_area,
      outcome,
      releaseReason: releaseReasonLabel(r.release_reason),
      // Riders are paid for delivered jobs and for packages they bring back.
      pay: (outcome === "delivered" || outcome === "returned") && r.pay !== null ? { amount_minor: r.pay.toString(), currency: r.currency as CurrencyCode } : null,
    };
  });
}
