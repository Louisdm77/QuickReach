import "server-only";
import { randomBytes } from "node:crypto";
import type { JSONValue } from "postgres";
import { type Actor, authorize } from "@/modules/access";
import {
  applyTransferEvent,
  cancelOpenIntents,
  createDeliveryIntent,
  finishWebhookEvent,
  latestDeliveryIntent,
  markRefundFailed,
  markRefundSent,
  recordFailedCharge,
  recordRefundFailed,
  recordRefundProcessed,
  reopenFailedRefund,
  recordSuccessfulCharge,
  requestFullRefund,
  setCheckoutUrl,
  storeWebhookEvent,
} from "@/modules/payments/server";
import { coreEnv } from "@/platform/config/env";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { AppError, ConflictError, NotFoundError } from "@/platform/errors";
import { logger } from "@/platform/logging";
import { createRefund, initializeTransaction, PaystackError, paystackConfigured, verifyTransaction, verifyWebhookSignature } from "@/platform/paystack";
import { offerToNearest } from "./auto-dispatch";
import { notifyDeliveryReleased } from "./notify";
import { onOrderDeliveryCancelled, onOrderPaid } from "./order-deliveries";
import { transition } from "./transitions";

/**
 * Paying for a delivery before a rider is sent.
 *
 * When Paystack is configured, a new delivery waits in "pending" until the
 * payment is confirmed by Paystack (signed webhook, or our server asking
 * Paystack directly when the business returns from the payment page). Only
 * then does it go to riders. Cancelling a paid delivery before pickup refunds
 * it in full. Without Paystack keys, deliveries go to riders straight away and
 * fees are settled outside the app (the pilot arrangement).
 */
const log = logger.child({ module: "payments" });
const CHECKOUT_MINUTES = 30;

export const paymentsRequired = (): boolean => paystackConfigured();

export type PendingDelivery = { id: string; organization_id: string; pickup_branch_id: string | null; status: string; reference: string; currency: string; fee_minor: bigint; slug: string };

async function loadForPayment(tx: Tx, actor: Actor, organizationId: string, reference: string): Promise<PendingDelivery> {
  const [d] = await tx<PendingDelivery[]>`
    select d.id, d.organization_id, d.pickup_branch_id, d.status, d.reference, d.currency, d.fee_minor, o.slug::text as slug
    from logistics.deliveries d join org.organizations o on o.id = d.organization_id
    where d.reference = ${reference} and d.organization_id = ${organizationId}
    for update of d`;
  if (!d) throw NotFoundError("delivery");
  authorize(actor, "deliveries.create", { organizationId, branchId: d.pickup_branch_id });
  return d;
}

/** Returns the Paystack page to send the business to (reusing a still-valid one). */
export async function startDeliveryCheckout(actor: Actor, organizationId: string, reference: string, requestId: string): Promise<{ checkoutUrl: string }> {
  return openDeliveryCheckout(
    actor.userId,
    (tx) => loadForPayment(tx, actor, organizationId, reference),
    (d) => `/business/${d.slug}/deliveries/${d.reference}?payment=return`,
    requestId,
  );
}

/**
 * Opens (or reuses) Paystack's payment page for a delivery waiting for
 * payment. `load` finds and locks the delivery for the person paying.
 */
export async function openDeliveryCheckout(
  payerUserId: string,
  load: (tx: Tx) => Promise<PendingDelivery>,
  callbackPath: (d: PendingDelivery) => string,
  requestId: string,
): Promise<{ checkoutUrl: string }> {
  if (!paymentsRequired()) throw new AppError("conflict", "payment.not_enabled", "Online payment isn't switched on yet.");
  const prepared = await withTransaction({ actorId: payerUserId, actorType: "user", requestId }, async (tx) => {
    const d = await load(tx);
    if (d.status !== "pending") throw ConflictError("payment.not_needed", "This delivery doesn't need paying for.");
    const latest = await latestDeliveryIntent(tx, d.id);
    if (latest?.status === "successful") throw ConflictError("payment.already_paid", "This delivery is already paid for.");
    if (latest && latest.status === "initiated" && latest.checkout_url && latest.expires_at.getTime() > Date.now() + 2 * 60_000) {
      return { kind: "reuse", url: latest.checkout_url } as const;
    }
    const [who] = await tx<{ email: string | null }[]>`select email::text as email from identity.users where id = ${payerUserId}`;
    const providerRef = `QRP-${randomBytes(9).toString("base64url")}`;
    const intent = await createDeliveryIntent(tx, {
      organizationId: d.organization_id,
      deliveryId: d.id,
      payerUserId,
      reference: providerRef,
      currency: d.currency,
      amountMinor: d.fee_minor,
      expiresAt: new Date(Date.now() + CHECKOUT_MINUTES * 60_000),
    });
    return { kind: "new", intent, delivery: d, email: who?.email ?? `payments+${d.organization_id}@quickreach.invalid` } as const;
  });
  if (prepared.kind === "reuse") return { checkoutUrl: prepared.url };

  const { intent, delivery, email } = prepared;
  // Outside the transaction: never hold database locks while waiting on the internet.
  const { authorizationUrl } = await initializeTransaction({
    email,
    amountMinor: intent.amount_minor,
    currency: intent.currency,
    reference: intent.provider_reference,
    callbackUrl: `${coreEnv().APP_URL}${callbackPath(delivery)}`,
    metadata: { delivery_reference: delivery.reference, payment_intent_id: intent.id },
  });
  await withTransaction({ actorId: payerUserId, actorType: "user", requestId }, (tx) => setCheckoutUrl(tx, intent.id, authorizationUrl));
  return { checkoutUrl: authorizationUrl };
}

type Charge = { reference: string; id: number | string; amount: number; currency: string; fees: number | null; paid_at: string | null };

/** Applies a confirmed charge: records it, then releases the delivery to riders (or refunds if it was cancelled meanwhile). */
async function applyCharge(tx: Tx, charge: Charge, raw: JSONValue, webhookEventId: string | null): Promise<{ refund: Awaited<ReturnType<typeof requestFullRefund>> }> {
  const { intent, newlySucceeded, duplicateRefund } = await recordSuccessfulCharge(tx, {
    reference: charge.reference,
    providerTransactionId: String(charge.id),
    amountMinor: BigInt(charge.amount),
    currency: charge.currency,
    feeMinor: BigInt(charge.fees ?? 0),
    paidAt: charge.paid_at ? new Date(charge.paid_at) : new Date(),
    raw,
    webhookEventId,
  });
  // Paid twice (two checkout pages): the extra payment goes straight back.
  if (duplicateRefund) return { refund: duplicateRefund };
  if (newlySucceeded && intent.order_id) {
    const [order] = await tx<{ status: string }[]>
      `select status from commerce.orders where id = ${intent.order_id}`;
    if (order?.status === "cancelled") {
      return {
        refund: await requestFullRefund(tx, {
          orderId: intent.order_id,
          requestedBy: await systemUser(tx, intent.id),
          reason: "Paid after the shop order was cancelled",
        }),
      };
    }
    await onOrderPaid(tx, intent.order_id);
    return { refund: null };
  }
  if (!newlySucceeded || !intent.delivery_id) return { refund: null };
  const [d] = await tx<{ status: string }[]>`select status from logistics.deliveries where id = ${intent.delivery_id} for update`;
  if (d?.status === "pending") {
    await transition(tx, intent.delivery_id, "request_driver", { status: "searching_for_driver" });
    const eventId = await emitEvent(tx, { type: "delivery.paid", aggregateType: "delivery", aggregateId: intent.delivery_id, organizationId: intent.organization_id });
    await notifyDeliveryReleased(tx, intent.delivery_id, eventId);
    await offerToNearest(tx, intent.delivery_id);
    return { refund: null };
  }
  if (d?.status === "cancelled") {
    return { refund: await requestFullRefund(tx, { deliveryId: intent.delivery_id, requestedBy: await systemUser(tx, intent.id), reason: "Paid after the delivery was cancelled" }) };
  }
  return { refund: null };
}

/**
 * An admin sends a refund Paystack definitely refused to Paystack again (fresh
 * two-step sign-in required). Only a refund marked failed can be retried, and a
 * refund is only marked failed when Paystack clearly refused it, never after a
 * timeout or server error (that one could still go through).
 */
export async function retryRefund(actor: Actor, refundId: string, requestId: string): Promise<RefundSendOutcome> {
  authorize(actor, "refunds.create");
  const refund = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const r = await reopenFailedRefund(tx, refundId);
    await recordAudit(tx, { actorId: actor.userId, organizationId: r.organizationId, action: "payment.refund_retried", resourceType: "refund", resourceId: r.refundId });
    return r;
  });
  return sendRefund(refund, requestId);
}

/** Refunds need a person on record; for automatic ones we use whoever started the payment. */
async function systemUser(tx: Tx, intentId: string): Promise<string> {
  const [row] = await tx<{ payer: string }[]>`select payer_user_id as payer from finance.payment_intents where id = ${intentId}`;
  return row!.payer;
}

/**
 * "sent": Paystack accepted the request. "failed": Paystack clearly refused it, so nothing
 * happened there and it may be retried. "unconfirmed": no clear answer (timeout or a
 * Paystack server error): the refund may still go through, so it stays "requested" and
 * must never be retried until its real status is known.
 */
export type RefundSendOutcome = "sent" | "failed" | "unconfirmed";

async function sendRefund(refund: NonNullable<Awaited<ReturnType<typeof requestFullRefund>>>, requestId: string): Promise<RefundSendOutcome> {
  try {
    const r = await createRefund({ reference: refund.reference, amountMinor: refund.amountMinor, merchantNote: "Dehlivar refund" });
    await withTransaction({ actorId: null, actorType: "system", requestId }, (tx) => markRefundSent(tx, refund.refundId, String(r.id)));
    return "sent";
  } catch (error) {
    if (error instanceof PaystackError && error.refused) {
      log.error({ err: error, refundId: refund.refundId }, "Paystack refused the refund request");
      await withTransaction({ actorId: null, actorType: "system", requestId }, (tx) => markRefundFailed(tx, refund.refundId));
      return "failed";
    }
    log.error({ err: error, refundId: refund.refundId }, "no clear answer from Paystack to a refund request; left unconfirmed, not retried");
    return "unconfirmed";
  }
}

/**
 * When the business comes back from the payment page, ask Paystack directly
 * (never trust the browser) and apply the result. Safe to repeat.
 */
export async function confirmDeliveryPayment(actor: Actor, organizationId: string, reference: string, requestId: string): Promise<"paid" | "pending" | "failed" | "none"> {
  if (!paymentsRequired()) return "none";
  const sql = db();
  const [delivery] = await sql<{ branch_id: string | null }[]>`
    select pickup_branch_id as branch_id from logistics.deliveries
    where reference = ${reference} and organization_id = ${organizationId}`;
  if (!delivery) throw NotFoundError("delivery");
  authorize(actor, "deliveries.view", { organizationId, branchId: delivery.branch_id });
  const [row] = await sql<{ provider_reference: string; status: string }[]>`
    select i.provider_reference, i.status from finance.payment_intents i
    join logistics.deliveries d on d.id = i.delivery_id
    where d.reference = ${reference} and d.organization_id = ${organizationId}
    order by i.created_at desc limit 1`;
  if (!row) return "none";
  if (row.status === "successful" || row.status === "refunded" || row.status === "partially_refunded") return "paid";
  if (row.status !== "initiated" && row.status !== "pending") return "failed";
  return confirmChargeByReference(row.provider_reference, requestId);
}

/**
 * Ask Paystack directly about one payment and apply the answer. Used when
 * someone returns from the payment page (deliveries and orders alike).
 */
export async function confirmChargeByReference(providerReference: string, requestId: string): Promise<"paid" | "pending" | "failed"> {
  const tx = await verifyTransaction(providerReference);
  if (tx.status === "success") {
    const { refund } = await withTransaction({ actorId: null, actorType: "system", requestId }, (t) => applyCharge(t, tx, tx as unknown as JSONValue, null));
    if (refund) await sendRefund(refund, requestId);
    return "paid";
  }
  if (tx.status === "failed" || tx.status === "abandoned" || tx.status === "reversed") {
    if (tx.status === "failed") await withTransaction({ actorId: null, actorType: "system", requestId }, (t) => recordFailedCharge(t, providerReference));
    return "failed";
  }
  return "pending";
}

/**
 * Paystack webhook. Only signed events are processed; each event is stored
 * once (a replay is acknowledged and ignored).
 */
export async function handlePaystackWebhook(rawBody: string, signature: string | null, requestId: string): Promise<{ status: number }> {
  if (!paymentsRequired() || !verifyWebhookSignature(rawBody, signature)) return { status: 401 };
  let event: { event?: string; data?: Record<string, unknown> };
  try {
    event = JSON.parse(rawBody) as typeof event;
  } catch {
    return { status: 400 };
  }
  const type = String(event.event ?? "");
  const data = event.data ?? {};
  const eventId = `${type}:${String(data.id ?? data.reference ?? "")}`;

  let refundToSend: Awaited<ReturnType<typeof requestFullRefund>> = null;
  await withTransaction({ actorId: null, actorType: "webhook", requestId }, async (tx) => {
    const stored = await storeWebhookEvent(tx, { provider: "paystack", eventId, eventType: type, payload: event as JSONValue });
    if (!stored) return; // duplicate delivery of the same event
    if (type === "charge.success" && typeof data.reference === "string" && typeof data.amount === "number") {
      const exists = await tx`select 1 from finance.payment_intents where provider = 'paystack' and provider_reference = ${data.reference}`;
      if (exists.length === 0) return finishWebhookEvent(tx, stored, "ignored");
      const { refund } = await applyCharge(tx, data as unknown as Charge, event as JSONValue, stored);
      refundToSend = refund;
      return finishWebhookEvent(tx, stored, "processed");
    }
    if (type === "refund.processed") {
      const ref = (data.transaction_reference ?? (data.transaction as { reference?: string } | undefined)?.reference) as string | undefined;
      if (ref) await recordRefundProcessed(tx, { reference: ref, amountMinor: BigInt(Number(data.amount ?? 0)), providerRefundId: String(data.id ?? "") });
      return finishWebhookEvent(tx, stored, ref ? "processed" : "ignored");
    }
    if (type.startsWith("charge.dispute.")) {
      // A card dispute (chargeback). Recorded with this stored event and shown in Admin, Money;
      // answering it and any money decision happen in the Paystack dashboard.
      const tr = data.transaction as { reference?: string } | undefined;
      const ref = typeof tr?.reference === "string" ? tr.reference : null;
      const known = ref ? (await tx`select 1 from finance.payment_intents where provider = 'paystack' and provider_reference = ${ref}`).length > 0 : false;
      const details = { reference: ref, disputeId: String(data.id ?? ""), disputeStatus: String(data.status ?? ""), resolution: data.resolution ?? null };
      if (type === "charge.dispute.remind") log.warn(details, "card dispute still open: answer it in the Paystack dashboard");
      else if (known) log.error(details, type === "charge.dispute.create" ? "card dispute opened: answer it in the Paystack dashboard" : "card dispute resolved: check the outcome in Admin, Money");
      return finishWebhookEvent(tx, stored, known ? "processed" : "ignored");
    }
    if (type === "refund.failed") {
      const ref = (data.transaction_reference ?? (data.transaction as { reference?: string } | undefined)?.reference) as string | undefined;
      const failed = ref ? await recordRefundFailed(tx, { reference: ref, providerRefundId: String(data.id ?? "") }) : null;
      if (failed) log.error({ refundId: failed, reference: ref }, "Paystack reports a refund failed; it needs retrying from Admin, Money");
      return finishWebhookEvent(tx, stored, failed ? "processed" : "ignored");
    }
    // Withdrawals to riders' and businesses' bank accounts.
    if ((type === "transfer.success" || type === "transfer.failed" || type === "transfer.reversed") && typeof data.reference === "string") {
      const reason = typeof data.reason === "string" && type !== "transfer.success" ? data.reason : null;
      const applied = await applyTransferEvent(tx, type, data.reference, reason);
      return finishWebhookEvent(tx, stored, applied ? "processed" : "ignored");
    }
    return finishWebhookEvent(tx, stored, "ignored");
  });
  if (refundToSend) await sendRefund(refundToSend, requestId);
  return { status: 200 };
}

/**
 * Called inside a cancellation: stop any unpaid checkout, and if the delivery
 * was paid, record a full refund. Send the refund with sendRefundAfterCancel
 * once the transaction has committed.
 */
export async function settleOnCancel(tx: Tx, deliveryId: string, cancelledBy: string, reason: string) {
  await cancelOpenIntents(tx, deliveryId);
  // A customer's order: cancelling its delivery cancels the order and refunds the customer.
  const refund = (await onOrderDeliveryCancelled(tx, deliveryId, cancelledBy, reason)) ?? (await requestFullRefund(tx, { deliveryId, requestedBy: cancelledBy, reason }));
  if (refund) await recordAudit(tx, { actorId: cancelledBy, organizationId: null, action: "payment.refund_requested", resourceType: "refund", resourceId: refund.refundId, reason });
  return refund;
}

export async function sendRefundAfterCancel(refund: Awaited<ReturnType<typeof settleOnCancel>>, requestId: string): Promise<void> {
  if (refund) await sendRefund(refund, requestId);
}

export type DeliveryPaymentInfo = { status: "not_required" | "unpaid" | "paid" | "refund_pending" | "refunded"; amountMinor: string | null };

export async function deliveryPaymentInfo(deliveryId: string): Promise<DeliveryPaymentInfo> {
  const sql = db();
  const [row] = await sql<{ status: string; amount: bigint; refund: string | null }[]>`
    select i.status, i.amount_minor as amount,
           (select r.status from finance.refunds r where r.payment_intent_id = i.id order by r.created_at desc limit 1) as refund
    from finance.payment_intents i where i.delivery_id = ${deliveryId}
    order by (i.status in ('successful', 'refunded', 'partially_refunded')) desc, i.created_at desc limit 1`;
  if (!row) return { status: paymentsRequired() ? "unpaid" : "not_required", amountMinor: null };
  if (row.status === "refunded") return { status: "refunded", amountMinor: row.amount.toString() };
  if (row.status === "successful" || row.status === "partially_refunded") {
    return { status: row.refund === "requested" || row.refund === "processing" ? "refund_pending" : "paid", amountMinor: row.amount.toString() };
  }
  return { status: "unpaid", amountMinor: row.amount.toString() };
}
