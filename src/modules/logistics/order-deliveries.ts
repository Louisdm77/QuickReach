import "server-only";
import { businessUserIds, queuePush, queueSms } from "@/modules/notifications/server";
import { recordOrderFulfilled, requestFullRefund, requestItemsRefund } from "@/modules/payments/server";
import type { Tx } from "@/platform/db";
import { emitEvent } from "@/platform/events";
import { referenceCode } from "@/platform/ids";
import { offerToNearest } from "./auto-dispatch";
import { notifyDeliveryReleased } from "./notify";
import { twoDifferentCodes } from "./codes";
import { transition } from "./transitions";

/**
 * Deliveries for customers' marketplace orders.
 *
 * The order's delivery is created when the business marks the order ready,
 * and goes straight to riders (it was paid for with the order). From then on
 * the order follows its delivery: collected -> handed off, delivered ->
 * fulfilled (and the item money becomes the business's), cancelled before
 * pickup -> order cancelled and refunded in full, brought back undelivered ->
 * order cancelled and the item money refunded (the delivery fee is kept).
 */
export type OrderDeliveryInput = {
  orderId: string;
  organizationId: string;
  fulfillmentId: string;
  branchId: string;
  cityId: string;
  currency: string;
  feeMinor: bigint;
  riderPayMinor: bigint;
  sizeClass: string;
  dropoff: { line1: string; area: string | null; landmark: string | null; instructions: string | null; latitude: number; longitude: number; name: string; phone: string };
};

export async function createOrderDelivery(tx: Tx, input: OrderDeliveryInput): Promise<{ reference: string }> {
  const [existing] = await tx<{ reference: string }[]>`select reference from logistics.deliveries where fulfillment_id = ${input.fulfillmentId}`;
  if (existing) return existing;
  const [area] = await tx<{ id: string | null }[]>`
    select (select s.id from geo.service_areas s where s.city_id = ${input.cityId} and s.is_active
            and extensions.st_covers(s.boundary, extensions.st_setsrid(extensions.st_makepoint(${input.dropoff.longitude}, ${input.dropoff.latitude}), 4326))
            order by s.created_at limit 1) as id`;
  const reference = referenceCode("QD");
  const [delivery] = await tx<{ id: string }[]>`
    insert into logistics.deliveries
      (reference, organization_id, fulfillment_id, pickup_branch_id, city_id, service_area_id, priority, required_vehicle_type,
       size_class, payer, currency, fee_minor, rider_pay_minor, proof_required)
    values (${reference}, ${input.organizationId}, ${input.fulfillmentId}, ${input.branchId}, ${input.cityId}, ${area?.id ?? null}, 'standard', 'motorcycle',
            ${input.sizeClass}, 'order_prepaid', ${input.currency}, ${input.feeMinor}, ${input.riderPayMinor}, 'otp')
    returning id`;
  const id = delivery!.id;
  await tx`
    insert into logistics.delivery_stops
      (delivery_id, organization_id, kind, sequence, line1, area, landmark, point, location_source, contact_name, contact_phone_e164)
    select ${id}, ${input.organizationId}, 'pickup', 1, a.line1, a.area, a.landmark, b.point, 'branch', b.name, coalesce(b.phone_e164, ${input.dropoff.phone})
    from org.vendor_branches b join geo.addresses a on a.id = b.address_id where b.id = ${input.branchId}`;
  await tx`
    insert into logistics.delivery_stops
      (delivery_id, organization_id, kind, sequence, line1, area, landmark, instructions, point, location_source, contact_name, contact_phone_e164)
    values (${id}, ${input.organizationId}, 'dropoff', 1, ${input.dropoff.line1}, ${input.dropoff.area}, ${input.dropoff.landmark}, ${input.dropoff.instructions},
            extensions.st_setsrid(extensions.st_makepoint(${input.dropoff.longitude}, ${input.dropoff.latitude}), 4326), 'map_pin',
            ${input.dropoff.name}, ${input.dropoff.phone})`;
  const codes = twoDifferentCodes();
  await tx`insert into logistics.delivery_codes (delivery_id, pickup_code, dropoff_code) values (${id}, ${codes.pickup}, ${codes.dropoff})`;
  await transition(tx, id, "request_driver", { status: "searching_for_driver" });
  const eventId = await emitEvent(tx, { type: "delivery.requested", aggregateType: "delivery", aggregateId: id, organizationId: input.organizationId, payload: { reference, orderId: input.orderId } });
  await notifyDeliveryReleased(tx, id, eventId);
  await offerToNearest(tx, id);
  return { reference };
}

type Link = { orderId: string; organizationId: string; fulfillmentId: string; currency: string; orderStatus: string; fulfillmentStatus: string };

async function linkOf(tx: Tx, deliveryId: string): Promise<Link | null> {
  const [row] = await tx<{ order_id: string; organization_id: string; fulfillment_id: string; currency: string; order_status: string; fulfillment_status: string }[]>`
    select o.id as order_id, o.organization_id, f.id as fulfillment_id, o.currency, o.status as order_status, f.status as fulfillment_status
    from logistics.deliveries d
    join commerce.fulfillments f on f.id = d.fulfillment_id
    join commerce.orders o on o.id = f.order_id
    where d.id = ${deliveryId}
    for update of o, f`;
  return row
    ? { orderId: row.order_id, organizationId: row.organization_id, fulfillmentId: row.fulfillment_id, currency: row.currency, orderStatus: row.order_status, fulfillmentStatus: row.fulfillment_status }
    : null;
}

async function moveFulfillment(tx: Tx, fulfillmentId: string, event: string, status: string) {
  await tx`select set_config('app.transition_event', ${event}, true)`;
  await tx`update commerce.fulfillments set status = ${status}, version = version + 1 where id = ${fulfillmentId}`;
  await tx`select set_config('app.transition_event', '', true)`;
}

async function moveOrder(tx: Tx, orderId: string, event: string, status: string, reason?: string) {
  await tx`select set_config('app.transition_event', ${event}, true), set_config('app.transition_reason', ${reason ?? ""}, true)`;
  await tx`update commerce.orders set status = ${status}, version = version + 1 ${reason ? tx`, cancel_reason = ${reason}` : tx``} where id = ${orderId}`;
  await tx`select set_config('app.transition_event', '', true), set_config('app.transition_reason', '', true)`;
}

/** The rider collected the order from the shop. */
export async function onOrderPickedUp(tx: Tx, deliveryId: string): Promise<void> {
  const link = await linkOf(tx, deliveryId);
  if (!link || link.fulfillmentStatus !== "ready_for_pickup") return;
  await moveFulfillment(tx, link.fulfillmentId, "hand_off", "handed_off");
  await tx`update commerce.fulfillments set handed_off_at = now() where id = ${link.fulfillmentId}`;
}

/** The customer has the order: it's fulfilled and the business is owed the item money. */
export async function onOrderDelivered(tx: Tx, deliveryId: string): Promise<void> {
  const link = await linkOf(tx, deliveryId);
  if (!link || link.orderStatus !== "ready") return;
  await moveOrder(tx, link.orderId, "fulfil", "fulfilled");
  await recordOrderFulfilled(tx, { orderId: link.orderId, organizationId: link.organizationId, currency: link.currency });
  await emitEvent(tx, { type: "order.fulfilled", aggregateType: "order", aggregateId: link.orderId, organizationId: link.organizationId });
}

/**
 * The rider brought the order back to the shop undelivered: the order is
 * cancelled, the shop isn't owed the items, and the customer gets the item
 * money back. The delivery fee isn't refunded, because the rider made the trip.
 */
export async function onOrderReturned(tx: Tx, deliveryId: string, by: string, reason: string) {
  const link = await linkOf(tx, deliveryId);
  if (!link) return null;
  if (["pending", "confirmed", "preparing", "ready"].includes(link.orderStatus)) await moveOrder(tx, link.orderId, "cancel", "cancelled", `Couldn't be delivered: ${reason}`);
  await emitEvent(tx, { type: "order.returned", aggregateType: "order", aggregateId: link.orderId, organizationId: link.organizationId, payload: { reason } });
  return requestItemsRefund(tx, { orderId: link.orderId, requestedBy: by, reason: `Returned undelivered: ${reason}` });
}

/** The order's delivery was cancelled before pickup: cancel the order and refund the customer in full. */
export async function onOrderDeliveryCancelled(tx: Tx, deliveryId: string, cancelledBy: string, reason: string) {
  const link = await linkOf(tx, deliveryId);
  if (!link) return null;
  if (["pending", "confirmed", "preparing", "ready"].includes(link.orderStatus)) await moveOrder(tx, link.orderId, "cancel", "cancelled", reason);
  if (link.fulfillmentStatus !== "cancelled" && link.fulfillmentStatus !== "handed_off") await moveFulfillment(tx, link.fulfillmentId, "cancel", "cancelled");
  return requestFullRefund(tx, { orderId: link.orderId, requestedBy: cancelledBy, reason });
}

/** A customer's order has been paid: tell the business there's a new order to accept. */
export async function onOrderPaid(tx: Tx, orderId: string): Promise<void> {
  const [o] = await tx<{ organization_id: string; status: string; phone: string | null; reference: string; slug: string }[]>`
    select o.organization_id, o.status, coalesce(b.phone_e164, org.contact_phone_e164) as phone, o.reference, org.slug::text as slug
    from commerce.orders o join org.vendor_branches b on b.id = o.branch_id join org.organizations org on org.id = o.organization_id
    where o.id = ${orderId}`;
  if (!o || o.status !== "pending") return;
  const eventId = await emitEvent(tx, { type: "order.paid", aggregateType: "order", aggregateId: orderId, organizationId: o.organization_id });
  if (o.phone) await queueSms(tx, { template: "order.vendor_new", phone: o.phone, organizationId: o.organization_id, sourceEventId: eventId, variables: { orderId } });
  await queuePush(tx, {
    userIds: await businessUserIds(tx, o.organization_id), template: "order.vendor_new", sourceEventId: eventId, organizationId: o.organization_id,
    message: { title: `New order ${o.reference}`, body: "A customer has paid. Open your Orders tab to accept it.", url: `/business/${o.slug}/orders` },
  });
}
