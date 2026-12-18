import "server-only";
import { type Actor, platformCityScope } from "@/modules/access";
import { db } from "@/platform/db";
import { ForbiddenError } from "@/platform/errors";
import { type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";
import { ACCEPT_MINUTES } from "./marketplace";

/** One shop order as admins see it (read-only). */
export type OpsOrder = {
  reference: string;
  shop: string;
  branch: string;
  city: string;
  customer: string;
  status: string;
  fulfillmentMethod: "delivery" | "pickup";
  total: MoneyDto;
  placedAt: Date;
  paidAt: Date | null;
  /** For a paid order the shop hasn't accepted: when it is cancelled automatically. */
  acceptBy: Date | null;
  payment: "unpaid" | "paid" | "refund_pending" | "refunded" | "refund_failed" | "partly_refunded";
  cancelReason: string | null;
  cancellationRequested: boolean;
  needsAttention: string | null;
  /** Paid, still waiting for the shop and past the acceptance deadline: staff may cancel and refund it. */
  overdue: boolean;
};

/**
 * Shop orders for the admin Orders page: "open" = not finished yet, "today" =
 * placed in the last 24 hours. City-scoped staff see only their cities.
 */
export async function listOrdersForOps(actor: Actor, view: "open" | "today"): Promise<OpsOrder[]> {
  const scope = platformCityScope(actor, "orders.view");
  if (scope === "none") throw ForbiddenError("ops.orders_forbidden");
  const cities = scope === "all" ? null : scope;
  const rows = await db()<{
    reference: string; shop: string; branch: string; city: string; customer: string | null; status: string; method: "delivery" | "pickup";
    total: bigint; currency: string; placed_at: Date; paid_at: Date | null; pay_status: string | null; refund_status: string | null;
    cancel_reason: string | null; cancel_requested: boolean;
  }[]>`
    select o.reference, org.display_name as shop, b.name as branch, c.name as city, u.display_name as customer, o.status,
           o.fulfillment_method as method, o.total_minor as total, o.currency, o.placed_at,
           pi.succeeded_at as paid_at, pi.status as pay_status,
           (select r.status from finance.refunds r where r.payment_intent_id = pi.id order by r.created_at desc limit 1) as refund_status,
           o.cancel_reason,
           exists (select 1 from commerce.order_cancellation_requests q where q.order_id = o.id and q.status = 'pending_business') as cancel_requested
    from commerce.orders o
    join org.organizations org on org.id = o.organization_id
    join org.vendor_branches b on b.id = o.branch_id
    join geo.cities c on c.id = b.city_id
    left join identity.customers cu on cu.id = o.customer_id
    left join identity.users u on u.id = cu.user_id
    left join lateral (select i.id, i.status, i.succeeded_at from finance.payment_intents i where i.order_id = o.id
                       order by (i.status in ('successful', 'refunded', 'partially_refunded', 'disputed')) desc, i.created_at desc limit 1) pi on true
    where o.channel = 'marketplace'
      and (${cities}::uuid[] is null or b.city_id = any(${cities}::uuid[]))
      and ${view === "open"
        ? db()`o.status in ('pending', 'confirmed', 'preparing', 'ready') and (o.status <> 'pending' or pi.status = 'successful')`
        : db()`o.placed_at > now() - interval '24 hours'`}
    order by o.placed_at desc
    limit 200`;
  return rows.map((r) => {
    const paid = r.pay_status === "successful" || r.pay_status === "partially_refunded" || r.pay_status === "refunded" || r.pay_status === "disputed";
    const payment: OpsOrder["payment"] =
      r.refund_status === "failed" ? "refund_failed"
      : r.pay_status === "refunded" ? "refunded"
      : r.pay_status === "partially_refunded" ? "partly_refunded"
      : r.refund_status === "requested" || r.refund_status === "processing" ? "refund_pending"
      : paid ? "paid" : "unpaid";
    const acceptBy = r.status === "pending" && r.paid_at ? new Date(r.paid_at.getTime() + ACCEPT_MINUTES * 60_000) : null;
    const overdue = payment === "paid" && acceptBy !== null && acceptBy.getTime() < Date.now();
    const needsAttention =
      payment === "refund_failed" ? "Refund failed: retry it in Money"
      : overdue && acceptBy!.getTime() < Date.now() - 2 * 60_000 ? "Not accepted in time and not yet cancelled"
      : r.cancel_requested ? "Customer asked to cancel: waiting for the shop"
      : null;
    return {
      reference: r.reference, shop: r.shop, branch: r.branch, city: r.city, customer: r.customer ?? "Customer", status: r.status,
      fulfillmentMethod: r.method, total: toDto(money(r.total, r.currency as CurrencyCode)), placedAt: r.placed_at, paidAt: r.paid_at,
      acceptBy, payment, cancelReason: r.cancel_reason, cancellationRequested: r.cancel_requested, needsAttention, overdue,
    };
  });
}
