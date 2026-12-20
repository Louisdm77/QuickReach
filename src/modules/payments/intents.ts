import "server-only";
import type { JSONValue } from "postgres";
import { type Actor, authorize } from "@/modules/access";
import { db, type Tx } from "@/platform/db";
import { ConflictError, NotFoundError } from "@/platform/errors";
import { applyBasisPoints, type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";
import { PAYSTACK_CLEARING, type AccountKey, postJournal, riderEarningsAccount } from "./ledger";
import { notifyRefundOutcome } from "./refund-notify";

/**
 * Payment intents: one attempt to collect money for a delivery. Status only
 * moves after the provider has confirmed it (signed webhook or the provider's
 * verify API), never because a browser said so.
 */
const DELIVERY_REVENUE: AccountKey = { ownerType: "platform", ownerId: null, purpose: "delivery_revenue", kind: "revenue" };
const PAYMENT_FEES: AccountKey = { ownerType: "platform", ownerId: null, purpose: "payment_fees", kind: "expense" };
/** Customers' money for items, held until the order is delivered. */
const ORDERS_HELD: AccountKey = { ownerType: "platform", ownerId: null, purpose: "customer_orders_held", kind: "liability" };
/** Doorly's commission on shop sales, earned when the order is delivered. */
const COMMISSION_REVENUE: AccountKey = { ownerType: "platform", ownerId: null, purpose: "shop_commission", kind: "revenue" };
const PLATFORM_REFUND_EXPENSE: AccountKey = { ownerType: "platform", ownerId: null, purpose: "refund_expense", kind: "expense" };
/** A second payment for something already paid (two checkout pages paid), held until Paystack returns it. */
const DUPLICATE_PAYMENTS_HELD: AccountKey = { ownerType: "platform", ownerId: null, purpose: "duplicate_payments_held", kind: "liability" };
export const businessSalesAccount = (organizationId: string): AccountKey => ({ ownerType: "organization", ownerId: organizationId, purpose: "sales_payable", kind: "liability" });
export const branchSalesAccount = (branchId: string): AccountKey => ({ ownerType: "branch", ownerId: branchId, purpose: "sales_payable", kind: "liability" });

export type IntentRow = {
  id: string;
  organization_id: string;
  delivery_id: string | null;
  order_id: string | null;
  status: string;
  provider_reference: string;
  currency: string;
  amount_minor: bigint;
  amount_refunded_minor: bigint;
  checkout_url: string | null;
  expires_at: Date;
};

export async function createDeliveryIntent(
  tx: Tx,
  input: { organizationId: string; deliveryId: string; payerUserId: string; reference: string; currency: string; amountMinor: bigint; expiresAt: Date },
): Promise<IntentRow> {
  const [row] = await tx<IntentRow[]>`
    insert into finance.payment_intents
      (organization_id, delivery_id, payer_user_id, provider, provider_reference, currency, amount_minor, idempotency_key, expires_at)
    values (${input.organizationId}, ${input.deliveryId}, ${input.payerUserId}, 'paystack', ${input.reference}, ${input.currency},
            ${input.amountMinor}, ${`delivery:${input.reference}`}, ${input.expiresAt})
    returning id, organization_id, delivery_id, order_id, status, provider_reference, currency, amount_minor, amount_refunded_minor, checkout_url, expires_at`;
  return row!;
}

export async function createOrderIntent(
  tx: Tx,
  input: { organizationId: string; orderId: string; payerUserId: string; reference: string; currency: string; amountMinor: bigint; expiresAt: Date },
): Promise<IntentRow> {
  const [row] = await tx<IntentRow[]>`
    insert into finance.payment_intents
      (organization_id, order_id, payer_user_id, provider, provider_reference, currency, amount_minor, idempotency_key, expires_at)
    values (${input.organizationId}, ${input.orderId}, ${input.payerUserId}, 'paystack', ${input.reference}, ${input.currency},
            ${input.amountMinor}, ${`order:${input.reference}`}, ${input.expiresAt})
    returning id, organization_id, delivery_id, order_id, status, provider_reference, currency, amount_minor, amount_refunded_minor, checkout_url, expires_at`;
  return row!;
}

/** The newest intent for an order (any status). */
export async function latestOrderIntent(tx: Tx, orderId: string): Promise<IntentRow | null> {
  const [row] = await tx<IntentRow[]>`
    select id, organization_id, delivery_id, order_id, status, provider_reference, currency, amount_minor, amount_refunded_minor, checkout_url, expires_at
    from finance.payment_intents where order_id = ${orderId} order by created_at desc limit 1`;
  return row ?? null;
}

/** How much of an order's payment is for items (held for the business) and how much for delivery. */
async function orderSplit(tx: Tx, orderId: string): Promise<{ items: bigint; delivery: bigint }> {
  const [o] = await tx<{ items: bigint; delivery: bigint }[]>`
    select subtotal_minor - discount_minor as items, total_minor - (subtotal_minor - discount_minor) as delivery from commerce.orders where id = ${orderId}`;
  if (!o) throw NotFoundError("order");
  return o;
}

/**
 * Doorly's commission on an order's items, at the rate written into the
 * order's quote when the customer was shown the price (none for orders quoted
 * before commission existed). Rounded half up to a whole kobo.
 */
export async function orderCommission(tx: Tx, orderId: string): Promise<{ items: bigint; commission: bigint; bps: number }> {
  const [o] = await tx<{ items: bigint; currency: string; bps: number | null }[]>`
    select o.subtotal_minor - o.discount_minor as items, o.currency, (q.breakdown ->> 'commissionBps')::int as bps
    from commerce.orders o left join pricing.price_quotes q on q.id = o.price_quote_id where o.id = ${orderId}`;
  if (!o) throw NotFoundError("order");
  const bps = o.bps ?? 0;
  const commission = applyBasisPoints(money(o.items, o.currency as CurrencyCode), bps).amountMinor;
  return { items: o.items, commission, bps };
}

/**
 * The order has been delivered: the item money now belongs to the business,
 * less Doorly's commission. Safe to call twice.
 */
export async function recordOrderFulfilled(tx: Tx, input: { orderId: string; organizationId: string; currency: string }): Promise<void> {
  const { items, commission } = await orderCommission(tx, input.orderId);
  const [order] = await tx<{ branch_id: string }[]>`
    select branch_id from commerce.orders where id = ${input.orderId} and organization_id = ${input.organizationId}`;
  if (!order) throw NotFoundError("order");
  const c = input.currency as CurrencyCode;
  await postJournal(tx, {
    kind: "order_fulfilled",
    referenceType: "order",
    referenceId: input.orderId,
    idempotencyKey: `order_fulfilled:${input.orderId}`,
    entries: [
      { account: ORDERS_HELD, amount: money(items, c) },
      { account: branchSalesAccount(order.branch_id), amount: money(-(items - commission), c) },
      { account: COMMISSION_REVENUE, amount: money(-commission, c) },
    ],
  });
}

export async function setCheckoutUrl(tx: Tx, intentId: string, url: string): Promise<void> {
  await tx`update finance.payment_intents set checkout_url = ${url} where id = ${intentId}`;
}

/** The newest intent for a delivery (any status). */
export async function latestDeliveryIntent(tx: Tx, deliveryId: string): Promise<IntentRow | null> {
  const [row] = await tx<IntentRow[]>`
    select id, organization_id, delivery_id, order_id, status, provider_reference, currency, amount_minor, amount_refunded_minor, checkout_url, expires_at
    from finance.payment_intents where delivery_id = ${deliveryId} order by created_at desc limit 1`;
  return row ?? null;
}

export type QueuedRefund = { refundId: string; reference: string; amountMinor: bigint };
/**
 * `duplicateRefund` is set when this charge paid for something another payment
 * had already paid for: the charge is recorded and refunded in full, and the
 * payment itself is never marked successful (one paid payment per order or delivery).
 */
export type ChargeResult = { intent: IntentRow; newlySucceeded: boolean; duplicateRefund: QueuedRefund | null };

/**
 * Records a successful charge reported by the provider. Checks the amount and
 * currency against what we asked for; posts the money to the ledger once.
 * Safe to call again for the same charge.
 */
export async function recordSuccessfulCharge(
  tx: Tx,
  input: { reference: string; providerTransactionId: string; amountMinor: bigint; currency: string; feeMinor: bigint; paidAt: Date; raw: JSONValue; webhookEventId: string | null },
): Promise<ChargeResult> {
  const [intent] = await tx<IntentRow[]>`
    select id, organization_id, delivery_id, order_id, status, provider_reference, currency, amount_minor, amount_refunded_minor, checkout_url, expires_at
    from finance.payment_intents where provider = 'paystack' and provider_reference = ${input.reference} for update`;
  if (!intent) throw NotFoundError("payment");
  if (intent.status === "successful" || intent.status === "partially_refunded" || intent.status === "refunded") return { intent, newlySucceeded: false, duplicateRefund: null };
  if (input.currency !== intent.currency || input.amountMinor !== intent.amount_minor) {
    // Never accept a payment for a different amount than we asked for.
    throw ConflictError("payment.amount_mismatch", "The amount paid does not match the amount due.", { reference: input.reference });
  }
  const [alreadyPaid] = await tx<{ id: string }[]>`
    select id from finance.payment_intents
    where id <> ${intent.id}
      and ((${intent.delivery_id}::uuid is not null and delivery_id = ${intent.delivery_id})
        or (${intent.order_id}::uuid is not null and order_id = ${intent.order_id}))
      and status in ('successful', 'partially_refunded', 'refunded', 'disputed')
    limit 1`;
  if (alreadyPaid) return { intent, newlySucceeded: false, duplicateRefund: await recordDuplicateCharge(tx, intent, input) };
  // A cancelled checkout (a shop order or a send) may still be completed at the provider.
  // Payments are only cancelled together with their order or delivery, so the caller
  // refunds such a charge in full; use the dedicated audited transition to record it.
  const transitionEvent = intent.status === "cancelled" ? "late_succeed" : "succeed";
  await tx`select set_config('app.transition_event', ${transitionEvent}, true)`;
  await tx`update finance.payment_intents set status = 'successful', succeeded_at = ${input.paidAt}, version = version + 1 where id = ${intent.id}`;
  await tx`select set_config('app.transition_event', '', true)`;
  await tx`
    insert into finance.payment_transactions
      (payment_intent_id, provider, provider_transaction_id, kind, status, currency, amount_minor, provider_fee_minor, webhook_event_id, raw_payload, occurred_at)
    values (${intent.id}, 'paystack', ${input.providerTransactionId}, 'charge', 'succeeded', ${input.currency}, ${input.amountMinor},
            ${input.feeMinor}, ${input.webhookEventId}, ${tx.json(input.raw)}, ${input.paidAt})
    on conflict (provider, provider_transaction_id, kind) do nothing`;
  const c = input.currency as CurrencyCode;
  // Deliveries: all of it is delivery revenue. Orders: items are held for the business until delivery.
  const split = intent.order_id ? await orderSplit(tx, intent.order_id) : { items: 0n, delivery: input.amountMinor };
  await postJournal(tx, {
    kind: intent.order_id ? "order_payment" : "delivery_payment",
    referenceType: "payment_intent",
    referenceId: intent.id,
    idempotencyKey: `${intent.order_id ? "order" : "delivery"}_payment:${intent.id}`,
    entries: [
      { account: PAYSTACK_CLEARING, amount: money(input.amountMinor - input.feeMinor, c) },
      { account: PAYMENT_FEES, amount: money(input.feeMinor, c) },
      { account: ORDERS_HELD, amount: money(-split.items, c) },
      { account: DELIVERY_REVENUE, amount: money(-split.delivery, c) },
    ],
  });
  return { intent: { ...intent, status: "successful" }, newlySucceeded: true, duplicateRefund: null };
}

/**
 * Someone paid twice for the same order or delivery (two checkout pages were
 * open). Record the extra charge, stop that checkout, hold the money in its own
 * ledger account and queue a full refund. Safe to call again for the same charge:
 * the refund is queued once (null on a repeat).
 */
async function recordDuplicateCharge(
  tx: Tx,
  intent: IntentRow,
  input: { providerTransactionId: string; amountMinor: bigint; currency: string; feeMinor: bigint; paidAt: Date; raw: JSONValue; webhookEventId: string | null },
): Promise<QueuedRefund | null> {
  if (intent.status === "initiated" || intent.status === "pending") {
    await tx`select set_config('app.transition_event', 'cancel', true)`;
    await tx`update finance.payment_intents set status = 'cancelled', version = version + 1 where id = ${intent.id}`;
    await tx`select set_config('app.transition_event', '', true)`;
  }
  await tx`
    insert into finance.payment_transactions
      (payment_intent_id, provider, provider_transaction_id, kind, status, currency, amount_minor, provider_fee_minor, webhook_event_id, raw_payload, occurred_at)
    values (${intent.id}, 'paystack', ${input.providerTransactionId}, 'charge', 'succeeded', ${input.currency}, ${input.amountMinor},
            ${input.feeMinor}, ${input.webhookEventId}, ${tx.json(input.raw)}, ${input.paidAt})
    on conflict (provider, provider_transaction_id, kind) do nothing`;
  const c = input.currency as CurrencyCode;
  await postJournal(tx, {
    kind: "duplicate_payment",
    referenceType: "payment_intent",
    referenceId: intent.id,
    idempotencyKey: `duplicate_payment:${intent.id}`,
    entries: [
      { account: PAYSTACK_CLEARING, amount: money(input.amountMinor - input.feeMinor, c) },
      { account: PAYMENT_FEES, amount: money(input.feeMinor, c) },
      { account: DUPLICATE_PAYMENTS_HELD, amount: money(-input.amountMinor, c) },
    ],
  });
  const [refund] = await tx<{ id: string }[]>`
    insert into finance.refunds (payment_intent_id, organization_id, currency, amount_minor, reason, status, idempotency_key, requested_by)
    values (${intent.id}, ${intent.organization_id}, ${intent.currency}, ${input.amountMinor}, 'Paid twice: the extra payment is returned', 'requested',
            ${`refund:${intent.id}:duplicate`}, (select payer_user_id from finance.payment_intents where id = ${intent.id}))
    on conflict (idempotency_key) do nothing
    returning id`;
  return refund ? { refundId: refund.id, reference: intent.provider_reference, amountMinor: input.amountMinor } : null;
}

/** A payment that failed or was abandoned at the provider. */
export async function recordFailedCharge(tx: Tx, reference: string): Promise<void> {
  const [intent] = await tx<{ id: string; status: string }[]>`
    select id, status from finance.payment_intents where provider = 'paystack' and provider_reference = ${reference} for update`;
  if (!intent || (intent.status !== "initiated" && intent.status !== "pending")) return;
  await tx`select set_config('app.transition_event', 'fail', true)`;
  await tx`update finance.payment_intents set status = 'failed', version = version + 1 where id = ${intent.id}`;
  await tx`select set_config('app.transition_event', '', true)`;
}

/** Stops an unpaid intent being used (the delivery or order was cancelled before paying). */
export async function cancelOpenIntents(tx: Tx, deliveryId: string | null, orderId?: string): Promise<void> {
  await tx`select set_config('app.transition_event', 'cancel', true)`;
  await tx`
    update finance.payment_intents set status = 'cancelled', version = version + 1
    where (delivery_id = ${deliveryId} or order_id = ${orderId ?? null}) and status in ('initiated', 'pending')`;
  await tx`select set_config('app.transition_event', '', true)`;
}

/** Records that we asked the provider to refund a paid delivery in full. */
export async function requestFullRefund(
  tx: Tx,
  input: ({ deliveryId: string; orderId?: never } | { orderId: string; deliveryId?: never }) & { requestedBy: string; reason: string },
): Promise<{ refundId: string; reference: string; amountMinor: bigint } | null> {
  const [intent] = input.orderId
    ? await tx<IntentRow[]>`
        select id, organization_id, delivery_id, order_id, status, provider_reference, currency, amount_minor, amount_refunded_minor, checkout_url, expires_at
        from finance.payment_intents where order_id = ${input.orderId} and status = 'successful' for update`
    : await tx<IntentRow[]>`
        select id, organization_id, delivery_id, order_id, status, provider_reference, currency, amount_minor, amount_refunded_minor, checkout_url, expires_at
        from finance.payment_intents where delivery_id = ${input.deliveryId!} and status = 'successful' for update`;
  if (!intent) return null;
  const [refund] = await tx<{ id: string }[]>`
    insert into finance.refunds (payment_intent_id, organization_id, currency, amount_minor, reason, status, idempotency_key, requested_by)
    values (${intent.id}, ${intent.organization_id}, ${intent.currency}, ${intent.amount_minor}, ${input.reason}, 'requested',
            ${`refund:${intent.id}:full`}, ${input.requestedBy})
    on conflict (idempotency_key) do update set reason = finance.refunds.reason
    returning id`;
  return { refundId: refund!.id, reference: intent.provider_reference, amountMinor: intent.amount_minor };
}

/**
 * Refund only the item money of a paid shop order (the delivery fee is kept:
 * the rider made the trip). Used when an order comes back undelivered.
 */
export async function requestItemsRefund(tx: Tx, input: { orderId: string; requestedBy: string; reason: string }): Promise<{ refundId: string; reference: string; amountMinor: bigint } | null> {
  const [intent] = await tx<IntentRow[]>`
    select id, organization_id, delivery_id, order_id, status, provider_reference, currency, amount_minor, amount_refunded_minor, checkout_url, expires_at
    from finance.payment_intents where order_id = ${input.orderId} and status = 'successful' for update`;
  if (!intent) return null;
  const { items } = await orderSplit(tx, input.orderId);
  const amount = items < intent.amount_minor ? items : intent.amount_minor;
  if (amount <= 0n) return null;
  const [refund] = await tx<{ id: string }[]>`
    insert into finance.refunds (payment_intent_id, organization_id, currency, amount_minor, reason, status, idempotency_key, requested_by)
    values (${intent.id}, ${intent.organization_id}, ${intent.currency}, ${amount}, ${input.reason}, 'requested',
            ${`refund:${intent.id}:items`}, ${input.requestedBy})
    on conflict (idempotency_key) do update set reason = finance.refunds.reason
    returning id`;
  return { refundId: refund!.id, reference: intent.provider_reference, amountMinor: amount };
}

export async function markRefundSent(tx: Tx, refundId: string, providerRefundId: string): Promise<void> {
  await tx`update finance.refunds set status = 'processing', provider_refund_id = ${providerRefundId} where id = ${refundId} and status = 'requested'`;
}

export async function markRefundFailed(tx: Tx, refundId: string): Promise<void> {
  await tx`update finance.refunds set status = 'failed', completed_at = now() where id = ${refundId} and status in ('requested', 'processing')`;
}

/**
 * The provider reports that a refund failed. Marks our matching refund failed
 * (instead of leaving it "processing" forever) so admins see it and can retry.
 * Returns the refund id, or null if nothing matched or it was already settled.
 */
export async function recordRefundFailed(tx: Tx, input: { reference: string; providerRefundId: string }): Promise<string | null> {
  const [intent] = await tx<{ id: string }[]>`
    select id from finance.payment_intents where provider = 'paystack' and provider_reference = ${input.reference}`;
  if (!intent) return null;
  const [refund] = await tx<{ id: string }[]>`
    update finance.refunds set status = 'failed', completed_at = now()
    where id = (
      select id from finance.refunds
      where payment_intent_id = ${intent.id} and status in ('requested', 'processing')
      order by (provider_refund_id = ${input.providerRefundId}) desc nulls last, created_at
      limit 1)
    returning id`;
  if (refund) await notifyRefundOutcome(tx, refund.id, "failed");
  return refund?.id ?? null;
}

/** A refund that needs an admin's eye: failed (retryable) or still waiting on Paystack. */
export type AdminRefund = {
  id: string;
  amount: MoneyDto;
  reason: string;
  status: "requested" | "processing" | "failed";
  /** What Paystack last said (pending, processing, needs-attention, refused, not_found, unconfirmed...). */
  providerStatus: string | null;
  failureReason: string | null;
  providerRefundId: string | null;
  refundReference: string | null;
  paymentReference: string;
  attempts: number;
  requestedAt: Date;
  lastAttemptAt: Date | null;
  checkedAt: Date | null;
  failedAt: Date | null;
  /** The order or delivery reference it belongs to. */
  forReference: string | null;
  kind: "order" | "delivery";
};
/** Kept for callers that only need the failed ones. */
export type FailedRefund = AdminRefund;

async function adminRefunds(where: "failed" | "waiting"): Promise<AdminRefund[]> {
  const rows = await db()<{
    id: string; amount: bigint; currency: string; reason: string; status: AdminRefund["status"]; provider_status: string | null; failure_reason: string | null;
    provider_refund_id: string | null; provider_reference: string | null; payment_reference: string; attempts: number; created_at: Date;
    last_attempt_at: Date | null; provider_checked_at: Date | null; completed_at: Date | null; order_ref: string | null; delivery_ref: string | null;
  }[]>`
    select r.id, r.amount_minor as amount, r.currency, r.reason, r.status, r.provider_status, r.failure_reason, r.provider_refund_id,
           r.provider_reference, i.provider_reference as payment_reference, r.attempts, r.created_at, r.last_attempt_at,
           r.provider_checked_at, r.completed_at, o.reference as order_ref, d.reference as delivery_ref
    from finance.refunds r
    join finance.payment_intents i on i.id = r.payment_intent_id
    left join commerce.orders o on o.id = i.order_id
    left join logistics.deliveries d on d.id = i.delivery_id
    where ${where === "failed"
      ? db()`r.status = 'failed'`
      : db()`r.status in ('requested', 'processing') and coalesce(r.last_attempt_at, r.created_at) < now() - interval '10 minutes'`}
    order by coalesce(r.completed_at, r.last_attempt_at, r.created_at) desc
    limit 100`;
  return rows.map((r) => ({
    id: r.id,
    amount: toDto(money(r.amount, r.currency as CurrencyCode)),
    reason: r.reason,
    status: r.status,
    providerStatus: r.provider_status,
    failureReason: r.failure_reason,
    providerRefundId: r.provider_refund_id,
    refundReference: r.provider_reference,
    paymentReference: r.payment_reference,
    attempts: r.attempts,
    requestedAt: r.created_at,
    lastAttemptAt: r.last_attempt_at,
    checkedAt: r.provider_checked_at,
    failedAt: r.status === "failed" ? r.completed_at : null,
    forReference: r.order_ref ?? r.delivery_ref,
    kind: r.order_ref ? "order" : "delivery",
  }));
}

/** Refunds Paystack definitely refused or reported failed: these can be retried. */
export async function listFailedRefunds(actor: Actor): Promise<AdminRefund[]> {
  authorize(actor, "payments.view");
  return adminRefunds("failed");
}

/** Refunds sent more than 10 minutes ago and not yet confirmed: checked with Paystack, never retried. */
export async function listRefundsAwaitingConfirmation(actor: Actor): Promise<AdminRefund[]> {
  authorize(actor, "payments.view");
  return adminRefunds("waiting");
}

/** One step in a refund's history, from the audit log. */
export type RefundHistoryEntry = { at: Date; action: string; by: string; reason: string | null };

/** A refund Paystack confirmed as paid back, for the admin record. */
export type CompletedRefund = {
  id: string;
  amount: MoneyDto;
  reason: string;
  completedAt: Date | null;
  requestedAt: Date;
  /** Who asked for it: a staff member, the shop, or the customer (automatic refunds are filed under the payer). */
  requestedBy: string | null;
  providerRefundId: string | null;
  refundReference: string | null;
  paymentReference: string;
  attempts: number;
  forReference: string | null;
  kind: "order" | "delivery";
  history: RefundHistoryEntry[];
};

/** Refunds Paystack has confirmed, newest first, with who asked and what happened (read-only). */
export async function listCompletedRefunds(actor: Actor, limit = 50): Promise<CompletedRefund[]> {
  authorize(actor, "payments.view");
  const rows = await db()<{
    id: string; amount: bigint; currency: string; reason: string; completed_at: Date | null; created_at: Date; requested_by: string | null;
    provider_refund_id: string | null; provider_reference: string | null; payment_reference: string; attempts: number;
    order_ref: string | null; delivery_ref: string | null;
    history: { at: string; action: string; by: string | null; actor_type: string; reason: string | null }[] | null;
  }[]>`
    select r.id, r.amount_minor as amount, r.currency, r.reason, r.completed_at, r.created_at, u.display_name as requested_by,
           r.provider_refund_id, r.provider_reference, i.provider_reference as payment_reference, r.attempts,
           o.reference as order_ref, d.reference as delivery_ref,
           (select json_agg(json_build_object('at', a.occurred_at, 'action', a.action, 'by', au.display_name, 'actor_type', a.actor_type, 'reason', a.reason)
                            order by a.occurred_at)
            from platform.audit_log a left join identity.users au on au.id = a.actor_id
            where (a.resource_type = 'refund' and a.resource_id = r.id)
               or (a.resource_type = 'order' and a.resource_id = i.order_id and a.action in
                   ('order.cancelled_by_admin', 'order.expired_unaccepted', 'order.rejected', 'order.cancelled_by_business', 'order.cancelled_by_customer', 'order.cancellation_request_approved'))
               or (a.resource_type = 'delivery' and a.resource_id = i.delivery_id and a.action like '%cancel%')) as history
    from finance.refunds r
    join finance.payment_intents i on i.id = r.payment_intent_id
    left join identity.users u on u.id = r.requested_by
    left join commerce.orders o on o.id = i.order_id
    left join logistics.deliveries d on d.id = i.delivery_id
    where r.status = 'succeeded'
    order by r.completed_at desc nulls last, r.created_at desc
    limit ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    amount: toDto(money(r.amount, r.currency as CurrencyCode)),
    reason: r.reason,
    completedAt: r.completed_at,
    requestedAt: r.created_at,
    requestedBy: r.requested_by,
    providerRefundId: r.provider_refund_id,
    refundReference: r.provider_reference,
    paymentReference: r.payment_reference,
    attempts: r.attempts,
    forReference: r.order_ref ?? r.delivery_ref,
    kind: r.order_ref ? "order" : "delivery",
    history: (r.history ?? []).map((h) => ({ at: new Date(h.at), action: h.action, by: h.by ?? (h.actor_type === "system" ? "Automatic" : h.actor_type), reason: h.reason })),
  }));
}

/** A card dispute (chargeback) Paystack told us about, as last reported. */
export type CardDispute = {
  disputeId: string;
  amount: MoneyDto | null;
  status: string;
  /** Paystack's outcome once resolved (for example "declined" or "merchant-accepted"); null while open. */
  resolution: string | null;
  lastEvent: "opened" | "reminder" | "resolved";
  at: Date;
  forReference: string | null;
  kind: "order" | "delivery" | null;
};

/** Card disputes from Paystack's dispute webhooks, newest first (one row per dispute, latest event). */
export async function listCardDisputes(actor: Actor): Promise<CardDispute[]> {
  authorize(actor, "payments.view");
  const rows = await db()<{ dispute_id: string; event_type: string; status: string | null; resolution: string | null; amount: string | null; currency: string | null; received_at: Date; order_ref: string | null; delivery_ref: string | null }[]>`
    select distinct on (e.payload -> 'data' ->> 'id')
           e.payload -> 'data' ->> 'id' as dispute_id, e.event_type,
           e.payload -> 'data' ->> 'status' as status, e.payload -> 'data' ->> 'resolution' as resolution,
           coalesce(e.payload -> 'data' ->> 'refund_amount', e.payload -> 'data' -> 'transaction' ->> 'amount') as amount,
           coalesce(e.payload -> 'data' ->> 'currency', e.payload -> 'data' -> 'transaction' ->> 'currency', i.currency) as currency,
           e.received_at, o.reference as order_ref, d.reference as delivery_ref
    from platform.webhook_events e
    left join finance.payment_intents i on i.provider = 'paystack' and i.provider_reference = e.payload -> 'data' -> 'transaction' ->> 'reference'
    left join commerce.orders o on o.id = i.order_id
    left join logistics.deliveries d on d.id = i.delivery_id
    where e.provider = 'paystack' and e.event_type like 'charge.dispute.%' and e.payload -> 'data' ->> 'id' is not null
    order by e.payload -> 'data' ->> 'id', e.received_at desc`;
  return rows
    .map((r) => ({
      disputeId: r.dispute_id,
      amount: r.amount && /^\d+$/.test(r.amount) && r.currency && /^[A-Z]{3}$/.test(r.currency) ? toDto(money(BigInt(r.amount), r.currency as CurrencyCode)) : null,
      status: r.status ?? "unknown",
      resolution: r.resolution,
      lastEvent: (r.event_type === "charge.dispute.resolve" ? "resolved" : r.event_type === "charge.dispute.remind" ? "reminder" : "opened") as CardDispute["lastEvent"],
      at: r.received_at,
      forReference: r.order_ref ?? r.delivery_ref,
      kind: (r.order_ref ? "order" : r.delivery_ref ? "delivery" : null) as CardDispute["kind"],
    }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** The provider finished a refund: update the payment and the ledger once. */
export async function recordRefundProcessed(tx: Tx, input: { reference: string; amountMinor: bigint; providerRefundId: string }): Promise<void> {
  const [intent] = await tx<IntentRow[]>`
    select id, organization_id, delivery_id, order_id, status, provider_reference, currency, amount_minor, amount_refunded_minor, checkout_url, expires_at
    from finance.payment_intents where provider = 'paystack' and provider_reference = ${input.reference} for update`;
  if (!intent) throw NotFoundError("payment");
  const [duplicate] = await tx<{ id: string; amount_minor: bigint; currency: string }[]>`
    select id, amount_minor, currency from finance.refunds
    where payment_intent_id = ${intent.id} and idempotency_key = ${`refund:${intent.id}:duplicate`} and status in ('requested', 'processing')
    for update`;
  if (duplicate) {
    // The returned second payment: the payment itself stays as it was (never successful).
    if (duplicate.amount_minor !== input.amountMinor) {
      throw ConflictError("refund.provider_amount_mismatch", "The provider-confirmed refund amount does not match the recorded refund.");
    }
    await tx`update finance.refunds set status = 'succeeded', completed_at = now(), provider_refund_id = coalesce(provider_refund_id, ${input.providerRefundId}) where id = ${duplicate.id}`;
    const dc = duplicate.currency as CurrencyCode;
    await postJournal(tx, {
      kind: "duplicate_payment_refund",
      referenceType: "refund",
      referenceId: duplicate.id,
      idempotencyKey: `duplicate_payment_refund:${duplicate.id}`,
      entries: [
        { account: DUPLICATE_PAYMENTS_HELD, amount: money(duplicate.amount_minor, dc) },
        { account: PAYSTACK_CLEARING, amount: money(-duplicate.amount_minor, dc) },
      ],
    });
    await notifyRefundOutcome(tx, duplicate.id, "succeeded");
    return;
  }
  const [refund] = await tx<{ id: string; status: string; amount_minor: bigint; review_id: string | null; cost_bearer: string | null; branch_id: string | null; driver_id: string | null }[]>`
    select id, status, amount_minor, review_id, cost_bearer, branch_id, driver_id from finance.refunds
    where payment_intent_id = ${intent.id} and status in ('requested', 'processing')
      and (review_id is null or provider_refund_id = ${input.providerRefundId} or provider_refund_id is null)
    order by (provider_refund_id = ${input.providerRefundId}) desc nulls last, created_at limit 1 for update`;
  if (!refund) return; // already recorded
  if (refund.amount_minor !== input.amountMinor) {
    throw ConflictError("refund.provider_amount_mismatch", "The provider-confirmed refund amount does not match the recorded refund.");
  }
  await tx`update finance.refunds set status = 'succeeded', completed_at = now(), provider_refund_id = coalesce(provider_refund_id, ${input.providerRefundId}) where id = ${refund.id}`;
  const refunded = intent.amount_refunded_minor + refund.amount_minor;
  await tx`select set_config('app.transition_event', ${refunded >= intent.amount_minor ? "refund_full" : "refund_partial"}, true)`;
  await tx`
    update finance.payment_intents
    set amount_refunded_minor = ${refunded}, status = ${refunded >= intent.amount_minor ? "refunded" : "partially_refunded"}, version = version + 1
    where id = ${intent.id}`;
  await tx`select set_config('app.transition_event', '', true)`;
  const c = intent.currency as CurrencyCode;
  if (refund.review_id) {
    // Post-handoff refunds are charged to the party selected in the audited decision.
    if (refund.cost_bearer === "business" && refund.branch_id) {
      await postJournal(tx, {
        kind: "post_handoff_business_refund", referenceType: "refund", referenceId: refund.id,
        idempotencyKey: `post_handoff_refund:${refund.id}`,
        entries: [
          { account: branchSalesAccount(refund.branch_id), amount: money(refund.amount_minor, c) },
          { account: PAYSTACK_CLEARING, amount: money(-refund.amount_minor, c) },
        ],
      });
    } else if (refund.cost_bearer === "rider" && refund.driver_id && refund.branch_id === null) {
      // The rider bears it: taken from what Doorly owes them (it may leave them owing Doorly).
      await postJournal(tx, {
        kind: "post_handoff_rider_refund", referenceType: "refund", referenceId: refund.id,
        idempotencyKey: `post_handoff_refund:${refund.id}`,
        entries: [
          { account: riderEarningsAccount(refund.driver_id), amount: money(refund.amount_minor, c) },
          { account: PAYSTACK_CLEARING, amount: money(-refund.amount_minor, c) },
        ],
      });
    } else if (refund.cost_bearer === "platform" && refund.branch_id === null && refund.driver_id === null) {
      await postJournal(tx, {
        kind: "post_handoff_platform_refund", referenceType: "refund", referenceId: refund.id,
        idempotencyKey: `post_handoff_refund:${refund.id}`,
        entries: [
          { account: PLATFORM_REFUND_EXPENSE, amount: money(refund.amount_minor, c) },
          { account: PAYSTACK_CLEARING, amount: money(-refund.amount_minor, c) },
        ],
      });
    } else {
      throw ConflictError("refund.review_accounting_invalid", "The approved refund has an invalid cost allocation.");
    }
  } else {
    // Preserve the established accounting for pre-handoff cancellation and return refunds.
    const split = intent.order_id ? await orderSplit(tx, intent.order_id) : { items: 0n, delivery: refund.amount_minor };
    const items = split.items < refund.amount_minor ? split.items : refund.amount_minor;
    await postJournal(tx, {
      kind: intent.order_id ? "order_refund" : "delivery_refund",
      referenceType: "refund", referenceId: refund.id,
      idempotencyKey: `${intent.order_id ? "order" : "delivery"}_refund:${refund.id}`,
      entries: [
        { account: ORDERS_HELD, amount: money(items, c) },
        { account: DELIVERY_REVENUE, amount: money(refund.amount_minor - items, c) },
        { account: PAYSTACK_CLEARING, amount: money(-refund.amount_minor, c) },
      ],
    });
  }
  await notifyRefundOutcome(tx, refund.id, "succeeded");
}

/** Stores a verified webhook once. Returns null if this exact event was already received. */
export async function storeWebhookEvent(tx: Tx, input: { provider: string; eventId: string; eventType: string; payload: JSONValue }): Promise<string | null> {
  const [row] = await tx<{ id: string }[]>`
    insert into platform.webhook_events (provider, provider_event_id, event_type, signature_verified, payload, status)
    values (${input.provider}, ${input.eventId}, ${input.eventType}, true, ${tx.json(input.payload)}, 'processing')
    on conflict on constraint webhook_events_provider_event_unique do nothing
    returning id`;
  return row?.id ?? null;
}

export async function finishWebhookEvent(tx: Tx, id: string, status: "processed" | "ignored"): Promise<void> {
  await tx`update platform.webhook_events set status = ${status}, processed_at = now(), attempts = attempts + 1 where id = ${id}`;
}
