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
 * Deliveries (business deliveries and personal sends) that were never paid for
 * are cancelled once the payment window has passed, so they don't sit on
 * "Waiting for payment" forever. Before cancelling, Paystack is asked about any
 * open payment, so a payment made at the last moment is never lost.
 */
export const UNPAID_EXPIRY_MINUTES = 60;
const log = logger.child({ module: "logistics" });

/**
 * Asks Paystack about each open payment. True means "don't cancel yet": it was
 * paid, Paystack still has it in progress (for up to a day), or Paystack
 * couldn't be reached.
 */
export async function paidOrStillPaying(openReferences: string[], createdAt: Date, requestId: string): Promise<boolean> {
  if (openReferences.length === 0 || !paymentsRequired()) return false;
  const dayOld = Date.now() - createdAt.getTime() > 24 * 60 * 60 * 1000;
  for (const ref of openReferences) {
    try {
      const result = await confirmChargeByReference(ref, requestId);
      if (result === "paid" || (result === "pending" && !dayOld)) return true;
    } catch (error) {
      if (error instanceof PaystackError && (error.status === 400 || error.status === 404)) continue; // Paystack has no such payment (the page was never used)
      log.warn({ err: error, providerReference: ref }, "could not check a payment before expiry; will try again later");
      return true;
    }
  }
  return false;
}

export async function expireUnpaidDeliveries(requestId: string, limit = 50): Promise<number> {
  const stale = await db()<{ id: string; reference: string; created_at: Date; open_refs: string[] }[]>`
    select d.id, d.reference, d.created_at,
           coalesce(array_agg(i.provider_reference) filter (where i.status in ('initiated', 'pending') and i.provider_reference is not null), '{}') as open_refs
    from logistics.deliveries d
    left join finance.payment_intents i on i.delivery_id = d.id
    where d.status = 'pending' and d.created_at < now() - make_interval(mins => ${UNPAID_EXPIRY_MINUTES})
      and not exists (select 1 from finance.payment_intents p where p.delivery_id = d.id
                      and p.status in ('successful', 'refunded', 'partially_refunded'))
    group by d.id, d.reference, d.created_at
    order by d.created_at limit ${limit}`;
  let cancelled = 0;
  for (const d of stale) {
    if (await paidOrStillPaying(d.open_refs, d.created_at, requestId)) continue;
    const done = await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
      const locked = await lockDelivery(tx, d.reference);
      if (locked.status !== "pending") return false;
      const [paid] = await tx`select 1 from finance.payment_intents where delivery_id = ${d.id} and status in ('successful', 'refunded', 'partially_refunded')`;
      if (paid) return false;
      await transition(tx, d.id, "cancel", { status: "cancelled" }, "payment_not_completed");
      await cancelOpenIntents(tx, d.id);
      await recordAudit(tx, {
        actorType: "system",
        actorId: null,
        organizationId: locked.organization_id,
        action: "delivery.expired_unpaid",
        resourceType: "delivery",
        resourceId: d.id,
        reason: `Not paid within ${UNPAID_EXPIRY_MINUTES} minutes`,
      });
      const eventId = await emitEvent(tx, { type: "delivery.cancelled", aggregateType: "delivery", aggregateId: d.id, organizationId: locked.organization_id, payload: { reference: d.reference, by: "system", reason: "unpaid" } });
      await pushDeliveryStage(tx, d.id, "expired", eventId);
      return true;
    });
    if (done) cancelled++;
  }
  return cancelled;
}
