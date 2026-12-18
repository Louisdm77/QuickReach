import "server-only";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { createRefund, PaystackError } from "@/platform/paystack";
import { db, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { queuePush } from "@/modules/notifications/server";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { logger } from "@/platform/logging";
import { format, money, parseMajor, type CurrencyCode } from "@/platform/money";
import { markRefundFailed, markRefundSent } from "./intents";

const log = logger.child({ module: "post-handoff-refund-review" });

export type PostHandoffRefundContext = {
  eligible: boolean;
  canReview: boolean;
  pendingRefund: boolean;
  orderReference: string | null;
  orderStatus: string | null;
  fulfillmentStatus: string | null;
  branchName: string | null;
  currency: string | null;
  amountMinor: string | null;
  refundedMinor: string | null;
  remainingMinor: string | null;
  paymentStatus: string | null;
  decision: null | {
    status: string;
    amountMinor: string | null;
    costBearer: string | null;
    reason: string;
    refundStatus: string | null;
  };
};

/** Context shown to authorised support staff; a support ticket alone never starts a refund. */
export async function getPostHandoffRefundContext(actor: Actor, ticketReference: string): Promise<PostHandoffRefundContext | null> {
  authorize(actor, "support.view");
  const [row] = await db()<{
    order_reference: string | null;
    order_status: string | null;
    fulfillment_status: string | null;
    handed_off_at: Date | null;
    branch_name: string | null;
    city_id: string | null;
    amount_minor: bigint | null;
    amount_refunded_minor: bigint | null;
    reserved_minor: bigint | null;
    currency: string | null;
    payment_status: string | null;
    review_status: string | null;
    decision_amount_minor: bigint | null;
    cost_bearer: string | null;
    decision_reason: string | null;
    refund_status: string | null;
  }[]>`
    select o.reference as order_reference, o.status as order_status, f.status as fulfillment_status, f.handed_off_at,
      b.name as branch_name, b.city_id, i.amount_minor, i.amount_refunded_minor,
      coalesce((select sum(r.amount_minor) from finance.refunds r
        where r.payment_intent_id = i.id and r.status in ('requested', 'processing')), 0)::bigint as reserved_minor,
      i.currency, i.status as payment_status,
      review.status as review_status, review.decision_amount_minor, review.cost_bearer, review.decision_reason,
      refund.status as refund_status
    from engagement.support_tickets t
    left join commerce.orders o on o.id = t.order_id
    left join commerce.fulfillments f on f.order_id = o.id
    left join org.vendor_branches b on b.id = o.branch_id
    left join lateral (
      select pi.id, pi.amount_minor, pi.amount_refunded_minor, pi.currency, pi.status
      from finance.payment_intents pi where pi.order_id = o.id
        and pi.status in ('successful', 'partially_refunded', 'refunded')
      order by pi.created_at desc limit 1
    ) i on true
    left join finance.refund_reviews review on review.support_ticket_id = t.id
    left join finance.refunds refund on refund.review_id = review.id
    where t.reference = ${ticketReference.trim().toUpperCase()}
    order by f.created_at desc nulls last limit 1`;
  if (!row) throw NotFoundError("support_ticket");
  if (!row.order_reference) return null;
  const handedOff = row.handed_off_at !== null || row.fulfillment_status === "handed_off" || row.order_status === "fulfilled";
  const scope = platformCityScope(actor, "refunds.create");
  const canReview = scope === "all" || (Array.isArray(scope) && row.city_id !== null && scope.includes(row.city_id));
  const remaining = row.amount_minor === null || row.amount_refunded_minor === null
    ? null
    : row.amount_minor - row.amount_refunded_minor - (row.reserved_minor ?? 0n);
  return {
    canReview,
    pendingRefund: (row.reserved_minor ?? 0n) > 0n,
    eligible: canReview && (row.reserved_minor ?? 0n) === 0n && handedOff && row.payment_status !== null && row.payment_status !== "refunded" && remaining !== null && remaining > 0n && !row.review_status,
    orderReference: row.order_reference,
    orderStatus: row.order_status,
    fulfillmentStatus: row.fulfillment_status,
    branchName: row.branch_name,
    currency: row.currency,
    amountMinor: row.amount_minor?.toString() ?? null,
    refundedMinor: row.amount_refunded_minor?.toString() ?? null,
    remainingMinor: remaining?.toString() ?? null,
    paymentStatus: row.payment_status,
    decision: row.review_status ? {
      status: row.review_status,
      amountMinor: row.decision_amount_minor?.toString() ?? null,
      costBearer: row.cost_bearer,
      reason: row.decision_reason ?? "",
      refundStatus: row.refund_status,
    } : null,
  };
}

export async function decidePostHandoffRefund(
  actor: Actor,
  ticketReference: string,
  input: { decision: "approve" | "decline"; amount: string; costBearer: "business" | "platform"; reason: string },
  requestId: string,
): Promise<{ decision: "approved" | "declined"; refundStatus: "processing" | "requested" | "failed" | null }> {
  const reason = input.reason.trim().replace(/\s+/g, " ");
  if (reason.length < 3 || reason.length > 500) {
    throw ValidationError("refund.review_reason_invalid", "Enter a reason between 3 and 500 characters.", [{ field: "reason", issue: "Required." }]);
  }

  const prepared = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [row] = await tx<{
      ticket_id: string; ticket_reference: string; requester_user_id: string; order_id: string; organization_id: string; order_reference: string; order_status: string;
      branch_id: string; city_id: string; fulfillment_status: string | null; handed_off_at: Date | null;
      intent_id: string | null; payment_status: string | null; provider_reference: string | null;
      currency: string | null; amount_minor: bigint | null; amount_refunded_minor: bigint | null;
    }[]>`
      select t.id as ticket_id, t.reference as ticket_reference, t.requester_user_id, o.id as order_id, o.organization_id, o.reference as order_reference, o.status as order_status,
        o.branch_id, b.city_id, f.status as fulfillment_status, f.handed_off_at,
        i.id as intent_id, i.status as payment_status, i.provider_reference, i.currency, i.amount_minor, i.amount_refunded_minor
      from engagement.support_tickets t
      join commerce.orders o on o.id = t.order_id
      join org.vendor_branches b on b.id = o.branch_id
      left join commerce.fulfillments f on f.order_id = o.id
      left join lateral (
        select pi.id, pi.status, pi.provider_reference, pi.currency, pi.amount_minor, pi.amount_refunded_minor
        from finance.payment_intents pi where pi.order_id = o.id
        order by pi.created_at desc limit 1
      ) i on true
      where t.reference = ${ticketReference.trim().toUpperCase()}
      order by f.created_at desc nulls last limit 1
      for update of t, o`;
    if (!row) throw NotFoundError("linked_order");
    authorize(actor, "support.view");
    authorize(actor, "refunds.create", { cityId: row.city_id });
    if (!(row.handed_off_at || row.fulfillment_status === "handed_off" || row.order_status === "fulfilled")) {
      throw ConflictError("refund.review_before_handoff", "This review is only for an order that has been handed to the rider or fulfilled.");
    }
    if (!row.intent_id || !row.provider_reference || !row.currency) {
      throw ConflictError("refund.review_payment_unavailable", "There is no refundable successful payment for this order.");
    }
    const [intent] = await tx<{ status: string; amount_minor: bigint; amount_refunded_minor: bigint }[]>`
      select status, amount_minor, amount_refunded_minor from finance.payment_intents where id = ${row.intent_id} for update`;
    if (!intent || (intent.status !== "successful" && intent.status !== "partially_refunded")) {
      throw ConflictError("refund.review_payment_unavailable", "There is no refundable successful payment for this order.");
    }
    const [existing] = await tx<{ id: string }[]>`select id from finance.refund_reviews where support_ticket_id = ${row.ticket_id} for update`;
    if (existing) throw ConflictError("refund.review_already_decided", "A refund decision has already been recorded for this support conversation.");

    if (input.decision === "decline") {
      await tx`
        insert into finance.refund_reviews
          (support_ticket_id, order_id, payment_intent_id, branch_id, status, decision_reason, reviewed_by)
        values (${row.ticket_id}, ${row.order_id}, ${row.intent_id}, ${row.branch_id}, 'declined', ${reason}, ${actor.userId})`;
      await recordAudit(tx, {
        actorId: actor.userId, organizationId: row.organization_id, action: "refund.post_handoff_declined",
        resourceType: "support_ticket", resourceId: row.ticket_id,
        after: { orderReference: row.order_reference, reason },
      });
      return { decision: "declined" as const, refundId: null, providerReference: null, amountMinor: null, ticketId: row.ticket_id, ticketReference: row.ticket_reference, requesterUserId: row.requester_user_id, merchantReason: reason };
    }

    const amount = parseMajor(input.amount, row.currency as CurrencyCode);
    if (amount.amountMinor <= 0n) throw ValidationError("refund.review_amount_invalid", "Enter a refund amount greater than zero.", [{ field: "amount", issue: "Must be greater than zero." }]);
    const [{ reserved = 0n } = { reserved: 0n }] = await tx<{ reserved: bigint }[]>`
      select coalesce(sum(amount_minor), 0)::bigint as reserved from finance.refunds
      where payment_intent_id = ${row.intent_id} and status in ('requested', 'processing')`;
    if (reserved > 0n) {
      throw ConflictError("refund.review_pending_refund", "Another refund for this payment is still awaiting confirmation. Wait for it to finish before approving another.");
    }
    const available = intent.amount_minor - intent.amount_refunded_minor;
    if (amount.amountMinor > available) {
      throw ConflictError("refund.review_amount_exceeded", "The refund amount exceeds the remaining refundable balance.", {
        remainingMinor: available.toString(), currency: row.currency,
      });
    }
    const branchId = input.costBearer === "business" ? row.branch_id : null;
    await tx`
      insert into finance.refund_reviews
        (support_ticket_id, order_id, payment_intent_id, branch_id, status, decision_amount_minor, cost_bearer, decision_reason, reviewed_by)
      values (${row.ticket_id}, ${row.order_id}, ${row.intent_id}, ${row.branch_id}, 'approved',
        ${amount.amountMinor}, ${input.costBearer}, ${reason}, ${actor.userId})`;
    const [review] = await tx<{ id: string }[]>`select id from finance.refund_reviews where support_ticket_id = ${row.ticket_id}`;
    const [refund] = await tx<{ id: string }[]>`
      insert into finance.refunds
        (payment_intent_id, organization_id, currency, amount_minor, reason, status, idempotency_key, requested_by, review_id, cost_bearer, branch_id)
      values (${row.intent_id}, ${row.organization_id}, ${row.currency}, ${amount.amountMinor}, ${reason}, 'requested',
        ${`post_handoff_review:${row.ticket_id}`}, ${actor.userId}, ${review!.id}, ${input.costBearer}, ${branchId})
      returning id`;
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: row.organization_id, action: "refund.post_handoff_approved",
      resourceType: "refund", resourceId: refund!.id,
      after: { orderReference: row.order_reference, amountMinor: amount.amountMinor.toString(), currency: row.currency, costBearer: input.costBearer, branchId, reason },
    });
    return { decision: "approved" as const, refundId: refund!.id, providerReference: row.provider_reference, amountMinor: amount.amountMinor, ticketId: row.ticket_id, ticketReference: row.ticket_reference, requesterUserId: row.requester_user_id, merchantReason: reason, currency: row.currency };
  });

  if (prepared.decision === "declined") {
    try {
      await notifyRefundDecision(actor.userId, requestId, prepared.ticketId, prepared.ticketReference, prepared.requesterUserId,
        `We reviewed your order issue and cannot approve a refund. Reason: ${prepared.merchantReason}`);
    } catch (error) {
      log.error({ err: error, ticketReference: prepared.ticketReference }, "refund decision notification failed");
    }
    return { decision: "declined", refundStatus: null };
  }
  let refundStatus: "processing" | "requested" | "failed";
  let customerMessage: string;
  try {
    const provider = await createRefund({
      reference: prepared.providerReference!,
      amountMinor: prepared.amountMinor!,
      merchantNote: `Dehlivar support review: ${prepared.merchantReason.slice(0, 80)}`,
    });
    await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, (tx) => markRefundSent(tx, prepared.refundId!, String(provider.id)));
    refundStatus = "processing";
    customerMessage = `We reviewed your order issue and approved a refund of ${format(money(prepared.amountMinor!, prepared.currency as CurrencyCode))}. The payment provider is processing it; we will update you when it is confirmed.`;
  } catch (error) {
    log.error({ err: error, refundId: prepared.refundId }, "approved post-handoff refund request failed");
    if (error instanceof PaystackError && error.refused) {
      await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, (tx) => markRefundFailed(tx, prepared.refundId!));
      refundStatus = "failed";
      customerMessage = "We approved your refund, but the payment provider rejected the request. Our support team is reviewing the payment before taking another step.";
    } else {
      // A timeout or server error may mean Paystack accepted the request. Leave it pending
      // for webhook reconciliation; retrying blindly could refund the customer twice.
      refundStatus = "requested";
      customerMessage = "We approved your refund. The payment provider did not confirm the request yet, so we are checking its status before retrying. You do not need to submit another request.";
    }
  }
  try {
    await notifyRefundDecision(actor.userId, requestId, prepared.ticketId, prepared.ticketReference, prepared.requesterUserId, customerMessage);
  } catch (error) {
    log.error({ err: error, ticketReference: prepared.ticketReference }, "refund decision notification failed");
  }
  return { decision: "approved", refundStatus };
}

async function notifyRefundDecision(
  actorId: string,
  requestId: string,
  ticketId: string,
  ticketReference: string,
  requesterUserId: string,
  body: string,
): Promise<void> {
  await withTransaction({ actorId, actorType: "user", requestId }, async (tx) => {
    await tx`insert into engagement.support_messages (ticket_id, author_user_id, author_role, body)
      values (${ticketId}, ${actorId}, 'agent', ${body})`;
    await tx`update engagement.support_tickets
      set status = 'pending_customer', last_message_at = now(), assigned_to = coalesce(assigned_to, ${actorId})
      where id = ${ticketId}`;
    const eventId = await emitEvent(tx, {
      type: "support.agent_replied", aggregateType: "support_ticket", aggregateId: ticketId,
      organizationId: null, payload: { reference: ticketReference },
    });
    await queuePush(tx, {
      userIds: [requesterUserId], template: "support.reply", sourceEventId: eventId,
      message: { title: "Dehlivar support replied", body: body.length > 120 ? `${body.slice(0, 117)}...` : body, url: `/help/${ticketReference}` },
    });
  });
}
