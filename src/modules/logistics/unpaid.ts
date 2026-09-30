import "server-only";
import { cancelOpenIntents } from "@/modules/payments/server";
import { db, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { logger } from "@/platform/logging";
import { PaystackError } from "@/platform/paystack";
import { confirmChargeByReference, paymentsRequired } from "./delivery-payment";
import { pushDeliveryStage } from "./notify";
import { lockDelivery, transition } from "./transitions";

/**
 * Things that were never paid for are cancelled once the payment window has
 * passed, so they don't sit on "Waiting for payment" for ever. Paystack is
 * asked first about every payment page that was opened, so a payment made at
 * the last moment is kept, never lost.
 */
export const UNPAID_MINUTES = 60;
const log = logger.child({ module: "unpaid" });

/**
 * True when it must NOT be cancelled yet: Paystack says it's paid (the payment
 * is then recorded), or it's still in progress (up to a day), or Paystack
 * couldn't be reached. No database connection is held while asking Paystack.
 */
export async function paidOrStillPaying(providerReferences: string[], createdAt: Date, requestId: string): Promise<boolean> {
  if (providerReferences.length === 0 || !paymentsRequired()) return false;
  const dayOld = Date.now() - createdAt.getTime() > 24 * 60 * 60 * 1000;
  for (const ref of providerReferences) {
    try {
      const result = await confirmChargeByReference(ref, requestId);
      if (result === "paid" || (result === "pending" && !dayOld)) return true;
    } catch (error) {
      // Paystack has never seen this payment page (it was never opened): nothing was paid.
      if (error instanceof PaystackError && (error.status === 400 || error.status === 404)) continue;
      log.warn({ err: error, providerReference: ref }, "could not check a payment; not cancelling yet");
      return true;
    }
  }
  return false;
}

/** Business deliveries and personal sends still waiting for payment after the window. */
export async function expireUnpaidDeliveries(requestId: string, limit = 20, budgetMs = 25_000): Promise<number> {
  const stopAt = Date.now() + budgetMs; // a time limit, so a slow Paystack can't keep this running
  const stale = await db()<{ id: string; reference: string; created_at: Date; refs: string[] }[]>`
    select d.id, d.reference, d.created_at,
           coalesce(array_agg(i.provider_reference) filter (where i.status in ('initiated', 'pending') and i.provider_reference is not null), '{}') as refs
    from logistics.deliveries d
    left join finance.payment_intents i on i.delivery_id = d.id
    where d.status = 'pending' and d.created_at < now() - make_interval(mins => ${UNPAID_MINUTES})
      and not exists (select 1 from finance.payment_intents p where p.delivery_id = d.id and p.status in ('successful', 'refunded', 'partially_refunded'))
    group by d.id
    order by d.created_at
    limit ${limit}`;
  let cancelled = 0;
  for (const d of stale) {
    if (Date.now() > stopAt) break;
    if (await paidOrStillPaying(d.refs, d.created_at, requestId)) continue;
    const done = await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
      const locked = await lockDelivery(tx, d.reference);
      if (locked.status !== "pending") return false;
      const [paid] = await tx`select 1 from finance.payment_intents where delivery_id = ${d.id} and status in ('successful', 'refunded', 'partially_refunded')`;
      if (paid) return false;
      await transition(tx, d.id, "cancel", { status: "cancelled" }, "payment_not_completed");
      await cancelOpenIntents(tx, d.id);
      await recordAudit(tx, { actorType: "system", actorId: null, organizationId: locked.organization_id, action: "delivery.expired_unpaid", resourceType: "delivery", resourceId: d.id, reason: `Not paid within ${UNPAID_MINUTES} minutes` });
      const eventId = await emitEvent(tx, { type: "delivery.cancelled", aggregateType: "delivery", aggregateId: d.id, organizationId: locked.organization_id, payload: { reference: d.reference, by: "system", reason: "unpaid" } });
      await pushDeliveryStage(tx, d.id, "expired", eventId);
      return true;
    });
    if (done) cancelled++;
  }
  return cancelled;
}
