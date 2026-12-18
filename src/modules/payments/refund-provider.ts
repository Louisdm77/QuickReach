import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { recordAudit } from "@/platform/events";
import { logger } from "@/platform/logging";
import { createRefund, fetchRefund, findRefundsByReference, listRefundsForTransaction, PaystackError, type PaystackRefund } from "@/platform/paystack";
import { recordRefundFailed, recordRefundProcessed } from "./intents";
import { notifyRefundOutcome } from "./refund-notify";

/**
 * Sending refunds to Paystack and finding out what really happened to them.
 *
 * Every attempt carries our own refund reference (rf_<refund id>_<attempt>), so a
 * request that got no clear answer can be looked up later. A refund is only marked
 * failed when Paystack clearly refused it, reported it failed, or (after a grace
 * period) has no record of it at all. Only a failed refund can be retried, and a
 * retry is refused while Paystack shows any refund for the payment still in progress.
 * The ledger is only touched through recordRefundProcessed, once Paystack confirms.
 */
const log = logger.child({ module: "payments", operation: "refunds" });

/** After a request with no clear answer, how long before "Paystack has no record of it" counts as failed. */
export const UNCONFIRMED_GRACE_MINUTES = 30;

export type RefundSendOutcome = "sent" | "failed" | "unconfirmed";

type RefundRow = {
  id: string;
  status: "requested" | "processing" | "succeeded" | "failed";
  amount: bigint;
  currency: string;
  attempts: number;
  provider_reference: string | null;
  provider_refund_id: string | null;
  last_attempt_at: Date | null;
  created_at: Date;
  intent_id: string;
  payment_reference: string;
  organization_id: string;
};

async function loadRefund(refundId: string): Promise<RefundRow | null> {
  const [row] = await db()<RefundRow[]>`
    select r.id, r.status, r.amount_minor as amount, r.currency, r.attempts, r.provider_reference, r.provider_refund_id,
           r.last_attempt_at, r.created_at, r.payment_intent_id as intent_id, i.provider_reference as payment_reference, r.organization_id
    from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id
    where r.id = ${refundId}`;
  return row ?? null;
}

const reasonText = (error: unknown) => (error instanceof Error ? error.message : "Unknown error").slice(0, 500);

/**
 * Sends one requested refund to Paystack. Safe to call for a refund that is no
 * longer "requested" (does nothing and reports "sent").
 */
export async function sendRefundToProvider(refundId: string, requestId: string, merchantNote = "Dehlivar refund"): Promise<RefundSendOutcome> {
  const attempt = await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
    const [r] = await tx<{ status: string; attempts: number; amount: bigint; payment_reference: string }[]>`
      select r.status, r.attempts, r.amount_minor as amount, i.provider_reference as payment_reference
      from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id
      where r.id = ${refundId} for update of r`;
    if (!r || r.status !== "requested") return null;
    const n = r.attempts + 1;
    const reference = `rf_${refundId.replaceAll("-", "")}_${n}`;
    await tx`
      update finance.refunds
      set attempts = ${n}, provider_reference = ${reference}, last_attempt_at = now(), provider_status = 'sending', failure_reason = null
      where id = ${refundId}`;
    return { reference, amount: r.amount, paymentReference: r.payment_reference };
  });
  if (!attempt) return "sent";
  try {
    const sent = await createRefund({ reference: attempt.paymentReference, amountMinor: attempt.amount, merchantNote, refundReference: attempt.reference });
    await db()`
      update finance.refunds set status = 'processing', provider_refund_id = ${String(sent.id)}, provider_status = ${sent.status.slice(0, 40)}, provider_checked_at = now()
      where id = ${refundId} and status = 'requested'`;
    return "sent";
  } catch (error) {
    if (error instanceof PaystackError && error.refused) {
      log.error({ err: error, refundId }, "Paystack refused the refund request");
      await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
        const [failed] = await tx<{ id: string }[]>`
          update finance.refunds set status = 'failed', completed_at = now(), provider_status = 'refused', failure_reason = ${reasonText(error)}
          where id = ${refundId} and status = 'requested' returning id`;
        if (failed) await notifyRefundOutcome(tx, failed.id, "failed");
      });
      return "failed";
    }
    log.error({ err: error, refundId }, "no clear answer from Paystack to a refund request; left unconfirmed, not retried");
    await db()`update finance.refunds set provider_status = 'unconfirmed', failure_reason = ${reasonText(error)} where id = ${refundId} and status = 'requested'`;
    return "unconfirmed";
  }
}

/** The Paystack transaction id of the payment's charge (needed to list its refunds). */
async function transactionIdOf(intentId: string): Promise<string | null> {
  const [t] = await db()<{ id: string }[]>`
    select provider_transaction_id as id from finance.payment_transactions
    where payment_intent_id = ${intentId} and kind = 'charge' and status = 'succeeded' order by occurred_at limit 1`;
  return t?.id ?? null;
}

/** Paystack's refunds for this refund: by its Paystack id, else our reference, else (older refunds) the transaction. */
async function lookUp(r: RefundRow): Promise<PaystackRefund | null> {
  if (r.provider_refund_id) return fetchRefund(r.provider_refund_id);
  if (r.provider_reference) return (await findRefundsByReference(r.provider_reference))[0] ?? null;
  const tx = await transactionIdOf(r.intent_id);
  if (!tx) return null;
  const known = await db()<{ id: string }[]>`select provider_refund_id as id from finance.refunds where payment_intent_id = ${r.intent_id} and provider_refund_id is not null`;
  const knownIds = new Set(known.map((k) => k.id));
  const candidates = (await listRefundsForTransaction(tx, r.currency)).filter((p) => !knownIds.has(String(p.id)) && BigInt(p.amount) === r.amount);
  return candidates.length === 1 ? candidates[0]! : null;
}

export type ReconcileResult = { status: RefundRow["status"]; providerStatus: string | null; changed: boolean };

/**
 * Asks Paystack what happened to one refund and records the answer: processed is
 * recorded (ledger included) exactly like Paystack's webhook; failed is marked
 * failed; pending, processing and needs-attention stay in progress. A refund that
 * got no clear answer and that Paystack has no record of after the grace period is
 * marked failed, so it can be retried safely.
 */
export async function reconcileRefund(refundId: string, requestId: string): Promise<ReconcileResult> {
  const r = await loadRefund(refundId);
  if (!r) throw NotFoundError("refund");
  if (r.status === "succeeded") return { status: r.status, providerStatus: "processed", changed: false };
  const found = await lookUp(r);
  const now = new Date();
  if (!found) {
    const sentAt = r.last_attempt_at ?? r.created_at;
    const pastGrace = now.getTime() - sentAt.getTime() > UNCONFIRMED_GRACE_MINUTES * 60_000;
    if (r.status === "requested" && pastGrace) {
      await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
        const [failed] = await tx<{ id: string }[]>`
          update finance.refunds set status = 'failed', completed_at = now(), provider_status = 'not_found', provider_checked_at = now(),
                 failure_reason = ${`Paystack has no record of this refund ${UNCONFIRMED_GRACE_MINUTES} minutes after it was requested, so it was never created.`}
          where id = ${r.id} and status = 'requested' returning id`;
        if (failed) await notifyRefundOutcome(tx, failed.id, "failed");
      });
      log.error({ refundId: r.id }, "refund never reached Paystack; marked failed so an admin can retry it");
      return { status: "failed", providerStatus: "not_found", changed: true };
    }
    await db()`update finance.refunds set provider_checked_at = now() where id = ${r.id}`;
    return { status: r.status, providerStatus: null, changed: false };
  }
  const providerStatus = found.status.slice(0, 40);
  if (found.status === "processed") {
    await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
      await tx`update finance.refunds set provider_refund_id = coalesce(provider_refund_id, ${String(found.id)}), status = case when status = 'requested' then 'processing' else status end where id = ${r.id}`;
      await recordRefundProcessed(tx, { reference: r.payment_reference, amountMinor: BigInt(found.amount), providerRefundId: String(found.id) });
      await tx`update finance.refunds set provider_status = 'processed', provider_checked_at = now() where id = ${r.id}`;
    });
    const after = await loadRefund(r.id);
    return { status: after?.status ?? r.status, providerStatus, changed: true };
  }
  if (found.status === "failed") {
    await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
      await tx`update finance.refunds set provider_refund_id = coalesce(provider_refund_id, ${String(found.id)}) where id = ${r.id}`;
      await recordRefundFailed(tx, { reference: r.payment_reference, providerRefundId: String(found.id) });
      await tx`update finance.refunds set provider_status = 'failed', provider_checked_at = now(), failure_reason = coalesce(failure_reason, 'Paystack reports the refund failed.') where id = ${r.id}`;
    });
    return { status: "failed", providerStatus, changed: r.status !== "failed" };
  }
  // pending, processing, needs-attention or anything new: still in progress at Paystack.
  await db()`
    update finance.refunds
    set provider_refund_id = coalesce(provider_refund_id, ${String(found.id)}), provider_status = ${providerStatus}, provider_checked_at = now(),
        status = case when status in ('requested', 'failed') then 'processing' else status end, completed_at = case when status = 'failed' then null else completed_at end
    where id = ${r.id} and status <> 'succeeded'`;
  return { status: "processing", providerStatus, changed: r.status !== "processing" };
}

/**
 * Checks refunds still waiting on Paystack (no clear answer, or no webhook yet) a
 * few at a time. Runs from the scheduled dispatch job.
 */
export async function reconcileStaleRefunds(requestId: string, limit = 3): Promise<number> {
  const due = await db()<{ id: string }[]>`
    select id from finance.refunds
    where status in ('requested', 'processing')
      and coalesce(last_attempt_at, created_at) < now() - interval '10 minutes'
      and (provider_checked_at is null or provider_checked_at < now() - interval '30 minutes')
    order by provider_checked_at nulls first, created_at
    limit ${limit}`;
  let changed = 0;
  for (const d of due) {
    try {
      if ((await reconcileRefund(d.id, requestId)).changed) changed++;
    } catch (error) {
      log.warn({ err: error, refundId: d.id }, "couldn't check a refund with Paystack; will try again later");
      await db()`update finance.refunds set provider_checked_at = now() where id = ${d.id}`;
    }
  }
  return changed;
}

/** An admin asks Paystack about one refund now. */
export async function checkRefundWithProvider(actor: Actor, refundId: string, requestId: string): Promise<ReconcileResult> {
  authorize(actor, "payments.view");
  return reconcileRefund(refundId, requestId);
}

/**
 * An admin retries a refund that definitely failed. First Paystack is asked again:
 * if any refund for this payment is still pending or processing there (or this one
 * turns out to have gone through), the retry is refused. Needs a reason; fresh
 * two-step sign-in (refunds.create); audited with the admin's name and reason.
 */
export async function retryFailedRefund(actor: Actor, refundId: string, reason: string, requestId: string): Promise<RefundSendOutcome> {
  authorize(actor, "refunds.create");
  const why = reason.trim();
  if (why.length < 3 || why.length > 300) throw ValidationError("refund.retry_reason", "Say why you are retrying this refund.", [{ field: "reason", issue: "Required." }]);
  const before = await loadRefund(refundId);
  if (!before) throw NotFoundError("refund");
  if (before.status !== "failed") throw ConflictError("refund.not_failed", "This refund isn't marked as failed, so there is nothing to retry.");
  // Has anything changed at Paystack since it was marked failed?
  const now = await reconcileRefund(refundId, requestId);
  if (now.status !== "failed") throw ConflictError("refund.not_failed", "Paystack now shows this refund as in progress or done, so there is nothing to retry.");
  const txId = await transactionIdOf(before.intent_id);
  if (txId) {
    const known = await db()<{ id: string }[]>`
      select provider_refund_id as id from finance.refunds where payment_intent_id = ${before.intent_id} and provider_refund_id is not null and status in ('succeeded', 'failed')`;
    const settled = new Set(known.map((k) => k.id));
    const open = (await listRefundsForTransaction(txId, before.currency)).filter((p) => p.status !== "failed" && p.status !== "processed" && !settled.has(String(p.id)));
    if (open.length > 0) {
      throw ConflictError("refund.provider_in_progress", "Paystack shows a refund for this payment still in progress. Check it before retrying, so the customer isn't refunded twice.");
    }
  }
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [r] = await tx<{ status: string; organization_id: string }[]>`select status, organization_id from finance.refunds where id = ${refundId} for update`;
    if (r?.status !== "failed") throw ConflictError("refund.not_failed", "This refund isn't marked as failed, so there is nothing to retry.");
    await tx`update finance.refunds set status = 'requested', completed_at = null where id = ${refundId}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: r.organization_id, action: "payment.refund_retried", resourceType: "refund", resourceId: refundId, reason: why });
  });
  return sendRefundToProvider(refundId, requestId);
}
