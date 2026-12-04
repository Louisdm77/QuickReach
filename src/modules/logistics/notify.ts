import "server-only";
import { businessUserIds, queuePush, queueSms } from "@/modules/notifications/server";
import type { Tx } from "@/platform/db";

/** Riders get at most one "new job" text in this many minutes. */
const RIDER_ALERT_GAP_MIN = 10;

/**
 * A delivery has just gone to riders: text the customer (tracking link and
 * delivery code). Finding the rider is auto-dispatch.ts (offerToNearest).
 */
export async function notifyDeliveryReleased(tx: Tx, deliveryId: string, sourceEventId: string): Promise<void> {
  const [d] = await tx<{ organization_id: string; city_id: string; phone: string; area: string | null; line1: string }[]>`
    select d.organization_id, d.city_id, x.contact_phone_e164 as phone, p.area, p.line1
    from logistics.deliveries d
    join logistics.delivery_stops x on x.delivery_id = d.id and x.kind = 'dropoff'
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    where d.id = ${deliveryId}`;
  if (!d) return;
  await queueSms(tx, { template: "delivery.customer_on_the_way", phone: d.phone, organizationId: d.organization_id, sourceEventId, variables: { deliveryId } });
}

/**
 * The job is open to every rider: text online riders in the city who are free
 * that it is waiting (at most one such text per rider every few minutes). Riders who already said no to
 * this job are left out.
 */
export async function alertFreeRiders(tx: Tx, deliveryId: string, sourceEventId: string): Promise<void> {
  const [d] = await tx<{ city_id: string; area: string | null; line1: string }[]>`
    select d.city_id, p.area, p.line1 from logistics.deliveries d
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    where d.id = ${deliveryId}`;
  if (!d) return;
  // Rider eligibility must not depend on having a phone number: push job offers
  // are independent of SMS delivery. Keep the phone nullable for the SMS step.
  const riders = await tx<{ user_id: string; phone: string | null }[]>`
    select dr.user_id, dr.contact_phone_e164 as phone
    from fleet.drivers dr
    join fleet.driver_availability a on a.driver_id = dr.id and a.state = 'online'
    where dr.status = 'active' and dr.home_city_id = ${d.city_id}
      and not exists (select 1 from logistics.deliveries j where j.assigned_driver_id = dr.id
                      and j.status in ('assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning'))
      and not exists (select 1 from engagement.notifications n where n.recipient_user_id = dr.user_id
                      and n.template_code = 'rider.new_job' and n.created_at > now() - make_interval(mins => ${RIDER_ALERT_GAP_MIN}))
      and not exists (select 1 from logistics.delivery_assignments a where a.delivery_id = ${deliveryId} and a.driver_id = dr.id
                      and a.status in ('released', 'declined'))
    limit 50`;
  for (const r of riders) {
    if (!r.phone) continue;
    await queueSms(tx, { template: "rider.new_job", phone: r.phone, userId: r.user_id, sourceEventId, variables: { area: d.area ?? d.line1 } });
  }
  await queuePush(tx, {
    userIds: riders.map((r) => r.user_id),
    template: "rider.new_job",
    sourceEventId,
    message: { title: "New delivery job", body: `A job is waiting near ${d.area ?? d.line1}. Open Deliverr to accept it.`, url: "/rider" },
  });
}

/** The rider has the package: tell the customer it's on the way. */
export async function notifyPickedUp(tx: Tx, deliveryId: string, sourceEventId: string): Promise<void> {
  const [d] = await tx<{ organization_id: string; phone: string }[]>`
    select d.organization_id, x.contact_phone_e164 as phone from logistics.deliveries d
    join logistics.delivery_stops x on x.delivery_id = d.id and x.kind = 'dropoff' where d.id = ${deliveryId}`;
  if (d) await queueSms(tx, { template: "delivery.customer_picked_up", phone: d.phone, organizationId: d.organization_id, sourceEventId, variables: { deliveryId } });
}

export type DeliveryStage = "assigned" | "picked_up" | "delivered" | "cancelled" | "expired" | "request_declined" | "missed" | "returning" | "returned";

const STAGE_TEXT: Record<DeliveryStage, { title: string; body: (who: string) => string }> = {
  assigned: { title: "A rider is coming", body: (who) => `${who} is heading to collect the package.` },
  picked_up: { title: "On the way", body: (who) => `${who} has the package and is on the way.` },
  delivered: { title: "Delivered", body: () => "The package has been delivered." },
  cancelled: { title: "Delivery cancelled", body: () => "This delivery was cancelled. Open Deliverr for details." },
  missed: { title: "Couldn't reach the receiver", body: (who) => `${who} is at the drop-off but couldn't reach the receiver. Please call them now. If nobody comes in about 10 minutes, the package comes back to you.` },
  returning: { title: "Coming back to you", body: (who) => `${who} couldn't deliver it and is bringing the package back. Give them your pickup code when they arrive.` },
  returned: { title: "Package returned", body: () => "The rider brought the package back to you." },
  request_declined: { title: "The rider you chose can't take it", body: () => "The job is now open to every rider nearby. You can also choose another rider." },
  expired: { title: "Delivery cancelled", body: () => "It wasn't paid for within an hour, so it was cancelled. Request it again when you're ready." },
};

/**
 * Phone notification to whoever is waiting on a delivery when it moves on:
 * the shopper for a shop order, the sender for a personal send, and the
 * business for its own deliveries (and when a shop order is delivered).
 */
export async function pushDeliveryStage(tx: Tx, deliveryId: string, stage: DeliveryStage, sourceEventId: string): Promise<void> {
  const [d] = await tx<{
    reference: string; organization_id: string; org_slug: string; is_personal: boolean;
    order_ref: string | null; order_user: string | null; sender_user: string | null; rider: string | null;
  }[]>`
    select d.reference, d.organization_id, o.slug::text as org_slug, o.slug = 'personal-sends' as is_personal,
           ord.reference as order_ref, oc.user_id as order_user, sc.user_id as sender_user,
           split_part(du.display_name, ' ', 1) as rider
    from logistics.deliveries d
    join org.organizations o on o.id = d.organization_id
    left join commerce.fulfillments f on f.id = d.fulfillment_id
    left join commerce.orders ord on ord.id = f.order_id
    left join identity.customers oc on oc.id = ord.customer_id
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    left join identity.customers sc on sc.id = r.sender_customer_id
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users du on du.id = dr.user_id
    where d.id = ${deliveryId}`;
  if (!d) return;
  const who = d.rider ? `Your rider ${d.rider}` : "Your rider";
  const text = STAGE_TEXT[stage];
  const template = `delivery.${stage}`;
  // For shop orders the business chose the rider, so a rider saying no is news for the business.
  if (d.order_ref && d.order_user && stage !== "request_declined") {
    const forCustomer: Partial<Record<DeliveryStage, [string, string]>> = {
      assigned: [text.title, `${who} is heading to the shop for your order.`],
      picked_up: [text.title, `${who} has your order and is on the way.`],
      delivered: [text.title, "Your order has been delivered. Enjoy!"],
      missed: ["Your rider is at your address", `${who} couldn't reach you. Call them now from your order page, or the order goes back to the shop.`],
      returning: ["Couldn't be delivered", "Your rider couldn't reach you, so the order is going back to the shop. You'll get the item money back."],
      returned: ["Refund on its way", "Your order went back to the shop and was cancelled. We're refunding the item money; the delivery fee isn't refunded."],
      cancelled: ["Cancelled", "Your order's delivery was cancelled, so the order is cancelled too. You'll get all your money back."],
    };
    const [title, body] = forCustomer[stage] ?? [text.title, text.body(who)];
    await queuePush(tx, { userIds: [d.order_user], template, sourceEventId, message: { title: `Order ${d.order_ref}: ${title.toLowerCase()}`, body, url: `/orders/${d.order_ref}` } });
    const forShop: Partial<Record<DeliveryStage, [string, string]>> = {
      delivered: [`Order ${d.order_ref} delivered`, "The customer has their order."],
      returning: [`Order ${d.order_ref} is coming back`, "The rider couldn't reach the customer. Take the order back and give the rider your pickup code."],
      returned: [`Order ${d.order_ref} returned`, "The order is back with you and was cancelled. The customer gets the item money back."],
    };
    const shop = forShop[stage];
    if (shop) {
      await queuePush(tx, {
        userIds: await businessUserIds(tx, d.organization_id), template, sourceEventId, organizationId: d.organization_id,
        message: { title: shop[0], body: shop[1], url: `/business/${d.org_slug}/orders` },
      });
    }
    return;
  }
  if (d.is_personal) {
    if (d.sender_user) await queuePush(tx, { userIds: [d.sender_user], template, sourceEventId, message: { title: text.title, body: text.body(who), url: `/send/${d.reference}` } });
    return;
  }
  await queuePush(tx, {
    userIds: await businessUserIds(tx, d.organization_id), template, sourceEventId, organizationId: d.organization_id,
    message: { title: `${d.reference}: ${text.title.toLowerCase()}`, body: text.body(d.rider ? `Rider ${d.rider}` : "The rider"), url: `/business/${d.org_slug}/deliveries/${d.reference}` },
  });
}

/** Who cancelled a job, as the rider is told. */
export type CancelledBy = "business" | "sender" | "deliverr";
const CANCELLED_BY: Record<CancelledBy, string> = { business: "the business", sender: "the sender", deliverr: "Deliverr" };

/**
 * The rider who had accepted a job is told it was cancelled, so they don't
 * ride to a pickup for nothing. (Riders only offered the job lose the offer
 * quietly; they hadn't set off.)
 */
export async function pushRiderJobCancelled(tx: Tx, deliveryId: string, by: CancelledBy, sourceEventId: string): Promise<void> {
  const [r] = await tx<{ user_id: string; reference: string }[]>`
    select dr.user_id, d.reference from logistics.deliveries d
    join fleet.drivers dr on dr.id = d.assigned_driver_id
    where d.id = ${deliveryId}`;
  if (!r) return;
  await queuePush(tx, {
    userIds: [r.user_id],
    template: "rider.job_cancelled",
    sourceEventId,
    message: { title: `Job ${r.reference} cancelled`, body: `It was cancelled by ${CANCELLED_BY[by]}. You don't need to go to the pickup.`, url: "/rider" },
  });
}
