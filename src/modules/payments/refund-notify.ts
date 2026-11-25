import "server-only";
import { businessUserIds, notifyStaff, queuePush } from "@/modules/notifications/server";
import type { Tx } from "@/platform/db";
import { emitEvent } from "@/platform/events";
import { type CurrencyCode, format, money } from "@/platform/money";

/**
 * A refund finished: the person or business who paid is told. A refund that
 * failed alerts the staff who look after payments instead (it must be paid
 * back by hand), since the payer can't fix it.
 */
export async function notifyRefund(tx: Tx, refundId: string, outcome: "succeeded" | "failed"): Promise<void> {
  const [r] = await tx<{
    amount: bigint;
    currency: string;
    organization_id: string | null;
    slug: string | null;
    order_ref: string | null;
    order_user: string | null;
    delivery_ref: string | null;
    sender_user: string | null;
    city_id: string | null;
  }[]>`
    select r.amount_minor as amount, r.currency, i.organization_id, o.slug::text as slug,
           ord.reference as order_ref, oc.user_id as order_user, d.reference as delivery_ref, sc.user_id as sender_user,
           coalesce(d.city_id, (select f.city_id from logistics.deliveries f
                                join commerce.fulfillments ff on ff.id = f.fulfillment_id where ff.order_id = i.order_id limit 1)) as city_id
    from finance.refunds r
    join finance.payment_intents i on i.id = r.payment_intent_id
    left join org.organizations o on o.id = i.organization_id
    left join commerce.orders ord on ord.id = i.order_id
    left join identity.customers oc on oc.id = ord.customer_id
    left join logistics.deliveries d on d.id = i.delivery_id
    left join logistics.delivery_requests rq on rq.id = d.delivery_request_id
    left join identity.customers sc on sc.id = rq.sender_customer_id
    where r.id = ${refundId}`;
  if (!r) return;
  const amount = format(money(r.amount, r.currency as CurrencyCode), "en-NG", { hideZeroMinor: true });
  const what = r.order_ref ? `order ${r.order_ref}` : `delivery ${r.delivery_ref ?? ""}`.trim();
  const eventId = await emitEvent(tx, { type: `refund.${outcome}`, aggregateType: "refund", aggregateId: refundId, organizationId: r.organization_id });

  if (outcome === "failed") {
    await notifyStaff(tx, {
      permission: "settlements.view",
      cityIds: r.city_id ? [r.city_id] : null,
      template: "ops.refund_failed",
      sourceEventId: eventId,
      message: { title: `Refund failed: ${amount}`, body: `For ${what}. Pay it back by hand.`, url: "/ops/money" },
    });
    return;
  }

  const message = { title: `Refund of ${amount} sent`, body: `For ${what}. It goes back to the card or account you paid with and can take a few days to show.` };
  if (r.order_user) {
    await queuePush(tx, { userIds: [r.order_user], template: "refund.succeeded", sourceEventId: eventId, message: { ...message, url: `/orders/${r.order_ref}` } });
  } else if (r.sender_user) {
    await queuePush(tx, { userIds: [r.sender_user], template: "refund.succeeded", sourceEventId: eventId, message: { ...message, url: `/send/${r.delivery_ref}` } });
  } else if (r.organization_id) {
    await queuePush(tx, {
      userIds: await businessUserIds(tx, r.organization_id),
      template: "refund.succeeded",
      sourceEventId: eventId,
      organizationId: r.organization_id,
      message: { ...message, url: `/business/${r.slug}/deliveries/${r.delivery_ref}` },
    });
  }
}
