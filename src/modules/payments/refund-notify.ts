import "server-only";
import { queuePush } from "@/modules/notifications/server";
import type { Tx } from "@/platform/db";
import { emitEvent } from "@/platform/events";
import { type CurrencyCode, format, money } from "@/platform/money";

/**
 * Tells the person who paid how their refund ended, in the same transaction
 * that records it: "succeeded" once Paystack confirms the money went back,
 * "failed" when Paystack refused or never made it (staff are then retrying, so
 * the message says so rather than asking the customer to do anything).
 * Call it only when the refund actually changed to that status.
 */
export async function notifyRefundOutcome(tx: Tx, refundId: string, outcome: "succeeded" | "failed"): Promise<void> {
  const [r] = await tx<{
    payer: string | null; amount: bigint; currency: string; organization_id: string | null; duplicate: boolean;
    order_ref: string | null; delivery_ref: string | null; sender_send: boolean;
  }[]>`
    select i.payer_user_id as payer, r.amount_minor as amount, r.currency, r.organization_id,
           r.idempotency_key like '%:duplicate' as duplicate, o.reference as order_ref, d.reference as delivery_ref,
           (dr.sender_customer_id is not null) as sender_send
    from finance.refunds r
    join finance.payment_intents i on i.id = r.payment_intent_id
    left join commerce.orders o on o.id = i.order_id
    left join logistics.deliveries d on d.id = i.delivery_id
    left join logistics.delivery_requests dr on dr.id = d.delivery_request_id
    where r.id = ${refundId}`;
  if (!r?.payer) return;
  const amount = format(money(r.amount, r.currency as CurrencyCode), "en-NG", { hideZeroMinor: true });
  const what = r.order_ref ? `order ${r.order_ref}` : r.delivery_ref ? `delivery ${r.delivery_ref}` : "your payment";
  const url = r.order_ref ? `/orders/${r.order_ref}` : r.delivery_ref && r.sender_send ? `/send/${r.delivery_ref}` : "/help";
  const eventId = await emitEvent(tx, {
    type: outcome === "succeeded" ? "refund.completed" : "refund.failed",
    aggregateType: "refund",
    aggregateId: refundId,
    organizationId: r.organization_id,
    payload: { reference: r.order_ref ?? r.delivery_ref },
  });
  const message =
    outcome === "succeeded"
      ? {
          title: "Your refund is complete",
          body: `${amount} ${r.duplicate ? "(your extra payment) " : ""}for ${what} has been refunded. Your bank may take a few working days to show it.`,
        }
      : {
          title: "Your refund is delayed",
          body: `Paystack couldn't complete the ${amount} refund for ${what}. Our team is sorting it out and will make sure you get your money back.`,
        };
  await queuePush(tx, { userIds: [r.payer], template: outcome === "succeeded" ? "refund.completed" : "refund.failed", sourceEventId: eventId, message: { ...message, url } });
}
