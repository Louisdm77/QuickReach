import "server-only";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import type { CurrencyCode, MoneyDto } from "@/platform/money";
import type { DeliveryStatus } from "./delivery-machine";
import { MAX_CODE_ATTEMPTS } from "./rider-jobs";
import { sendRefundAfterCancel, settleOnCancel } from "./delivery-payment";
import { offerToNearest } from "./auto-dispatch";
import { pushDeliveryStage, pushRiderJobCancelled } from "./notify";
import { lockDelivery, transition } from "./transitions";

/**
 * The admin's live view of deliveries, and the few things an admin can do to
 * help a stuck one: cancel it, take it off an unresponsive rider, or unlock
 * it after too many wrong codes. Every action is audited.
 */

const OPEN: DeliveryStatus[] = ["pending", "searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning"];
/** A job nobody has taken for this long is flagged. */
export const WAITING_TOO_LONG_MINUTES = 15;

export type OpsDelivery = {
  reference: string;
  status: DeliveryStatus;
  city: string;
  businessName: string;
  pickupArea: string;
  dropoffArea: string;
  recipientName: string;
  recipientPhone: string;
  riderName: string | null;
  riderPhone: string | null;
  fee: MoneyDto;
  createdAt: Date;
  minutesInStatus: number;
  codesLocked: boolean;
  needsAttention: string | null;
  riderPay: MoneyDto | null;
  /** none = no online payment found (settled outside the app). Shop order deliveries use the order's payment. */
  payment: "none" | "unpaid" | "paid" | "refund_pending" | "refunded" | "refund_failed";
};

export async function listDeliveriesForOps(actor: Actor, view: "open" | "today"): Promise<OpsDelivery[]> {
  const scope = platformCityScope(actor, "deliveries.view");
  if (scope === "none") throw ForbiddenError("ops.deliveries_forbidden");
  const sql = db();
  const rows = await sql<{
    reference: string;
    status: DeliveryStatus;
    city: string;
    business: string;
    pickup_area: string | null;
    pickup_line1: string;
    dropoff_area: string | null;
    dropoff_line1: string;
    recipient_name: string;
    recipient_phone: string;
    rider_name: string | null;
    rider_phone: string | null;
    fee: bigint;
    currency: string;
    created_at: Date;
    minutes: number;
    locked: boolean;
    rider_pay: bigint | null;
    pay_status: string | null;
    refund_status: string | null;
  }[]>`
    select d.reference, d.status, c.name as city, case when o.slug = 'personal-sends' then p.contact_name || ' (personal send)' else o.display_name end as business,
           p.area as pickup_area, p.line1 as pickup_line1, x.area as dropoff_area, x.line1 as dropoff_line1,
           x.contact_name as recipient_name, x.contact_phone_e164 as recipient_phone,
           u.display_name as rider_name, dr.contact_phone_e164 as rider_phone,
           d.fee_minor as fee, d.currency, d.created_at,
           floor(extract(epoch from now() - d.status_changed_at) / 60)::int as minutes,
           coalesce(k.pickup_attempts >= ${MAX_CODE_ATTEMPTS} or k.dropoff_attempts >= ${MAX_CODE_ATTEMPTS}, false) as locked,
           d.rider_pay_minor as rider_pay, pi.status as pay_status,
           (select r.status from finance.refunds r where r.payment_intent_id = pi.id order by r.created_at desc limit 1) as refund_status
    from logistics.deliveries d
    join geo.cities c on c.id = d.city_id
    join org.organizations o on o.id = d.organization_id
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    join logistics.delivery_stops x on x.delivery_id = d.id and x.kind = 'dropoff'
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users u on u.id = dr.user_id
    left join logistics.delivery_codes k on k.delivery_id = d.id
    -- A shop order's delivery is paid as part of the order (one payment for items
    -- and delivery), so that payment counts for its delivery too.
    left join lateral (
      select i.id, i.status from finance.payment_intents i
      where i.delivery_id = d.id
         or (d.fulfillment_id is not null
             and i.order_id = (select f.order_id from commerce.fulfillments f where f.id = d.fulfillment_id))
      order by (i.status in ('successful', 'refunded', 'partially_refunded')) desc, i.created_at desc limit 1
    ) pi on true
    where (${scope === "all"} or d.city_id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[]))
      and (
        (${view === "open"} and d.status in ${sql(OPEN)})
        or (${view === "today"} and d.created_at >= now() - interval '24 hours')
      )
    order by d.created_at desc
    limit 200`;
  return rows.map((r) => {
    const needsAttention = r.locked
      ? "Locked after wrong codes"
      : r.status === "searching_for_driver" && r.minutes >= WAITING_TOO_LONG_MINUTES
        ? `No rider for ${r.minutes} min`
        : r.status === "failed"
          ? "Delivery failed"
          : null;
    return {
      reference: r.reference,
      status: r.status,
      city: r.city,
      businessName: r.business,
      pickupArea: r.pickup_area ?? r.pickup_line1,
      dropoffArea: r.dropoff_area ?? r.dropoff_line1,
      recipientName: r.recipient_name,
      recipientPhone: r.recipient_phone,
      riderName: r.rider_name,
      riderPhone: r.rider_phone,
      fee: { amount_minor: r.fee.toString(), currency: r.currency as CurrencyCode },
      createdAt: r.created_at,
      minutesInStatus: r.minutes,
      codesLocked: r.locked,
      needsAttention: r.refund_status === "failed" ? "Refund failed: pay it back by hand" : needsAttention,
      riderPay: r.rider_pay === null ? null : { amount_minor: r.rider_pay.toString(), currency: r.currency as CurrencyCode },
      payment:
        r.pay_status === null
          ? "none"
          : r.refund_status === "failed"
            ? "refund_failed"
            : r.pay_status === "refunded"
              ? "refunded"
              : r.pay_status === "successful" || r.pay_status === "partially_refunded"
                ? r.refund_status === "requested" || r.refund_status === "processing"
                  ? "refund_pending"
                  : "paid"
                : "unpaid",
    };
  });
}

async function cityOf(reference: string): Promise<string> {
  const [row] = await db()<{ city_id: string }[]>`select city_id from logistics.deliveries where reference = ${reference}`;
  if (!row) throw NotFoundError("delivery");
  return row.city_id;
}

const reasonText = (reason: string) => {
  const r = reason.trim();
  if (r.length < 3 || r.length > 300) throw ValidationError("ops.reason_required", "Write a short reason (it is kept in the history).", [{ field: "reason", issue: "Required." }]);
  return r;
};

/** Cancel a delivery that no rider has collected yet. */
export async function opsCancelDelivery(actor: Actor, reference: string, reason: string, requestId: string): Promise<void> {
  const why = reasonText(reason);
  authorize(actor, "deliveries.cancel", { cityId: await cityOf(reference) });
  const refund = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const d = await lockDelivery(tx, reference);
    if (d.status === "cancelled") return null;
    if (!["pending", "searching_for_driver", "assigned", "at_pickup"].includes(d.status)) {
      throw ConflictError("delivery.cannot_cancel", "The rider already has the package. Call the rider and the business to arrange a return.");
    }
    await tx`
      update logistics.delivery_assignments set status = 'cancelled', ended_at = now(), responded_at = coalesce(responded_at, now())
      where delivery_id = ${d.id} and status in ('accepted', 'offered')`;
    await transition(tx, d.id, "cancel", { status: "cancelled" }, `admin: ${why}`);
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.cancelled_by_admin", resourceType: "delivery", resourceId: d.id, reason: why, before: { status: d.status } });
    const eventId = await emitEvent(tx, { type: "delivery.cancelled", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference, by: "admin" } });
    await pushDeliveryStage(tx, d.id, "cancelled", eventId);
    await pushRiderJobCancelled(tx, d.id, "deliverr", eventId);
    return settleOnCancel(tx, d.id, actor.userId, `Cancelled by Deliverr: ${why}`);
  });
  await sendRefundAfterCancel(refund, requestId);
}

/** Take a job off a rider who can't be reached, before pickup, so another rider can take it. */
export async function opsReleaseRider(actor: Actor, reference: string, reason: string, requestId: string): Promise<void> {
  const why = reasonText(reason);
  authorize(actor, "deliveries.assign", { cityId: await cityOf(reference) });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const d = await lockDelivery(tx, reference);
    if (d.status !== "assigned" && d.status !== "at_pickup") {
      throw ConflictError("delivery.cannot_release", d.status === "searching_for_driver" ? "No rider has this job." : "The rider already has the package.");
    }
    await tx`
      update logistics.delivery_assignments set status = 'released', ended_at = now(), release_reason = 'released_by_admin'
      where delivery_id = ${d.id} and status = 'accepted'`;
    await tx`update logistics.delivery_stops set arrived_at = null where delivery_id = ${d.id} and kind = 'pickup'`;
    await transition(tx, d.id, "unassign", { status: "searching_for_driver", assignedDriverId: null, assignedVehicleId: null }, `admin: ${why}`);
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.rider_released_by_admin", resourceType: "delivery", resourceId: d.id, reason: why, before: { driverId: d.assigned_driver_id } });
    await emitEvent(tx, { type: "delivery.unassigned", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference, by: "admin" } });
    await offerToNearest(tx, d.id);
  });
}

/** Clear the wrong-code counters after checking with the business and customer by phone. */
export async function opsUnlockCodes(actor: Actor, reference: string, reason: string, requestId: string): Promise<void> {
  const why = reasonText(reason);
  authorize(actor, "deliveries.update_status", { cityId: await cityOf(reference) });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const d = await lockDelivery(tx, reference);
    const [before] = await tx<{ pickup_attempts: number; dropoff_attempts: number }[]>`
      select pickup_attempts, dropoff_attempts from logistics.delivery_codes where delivery_id = ${d.id} for update`;
    await tx`update logistics.delivery_codes set pickup_attempts = 0, dropoff_attempts = 0 where delivery_id = ${d.id}`;
    if (!before) throw NotFoundError("delivery");
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.codes_unlocked", resourceType: "delivery", resourceId: d.id, reason: why, before: { pickupAttempts: before.pickup_attempts, dropoffAttempts: before.dropoff_attempts } });
  });
}
