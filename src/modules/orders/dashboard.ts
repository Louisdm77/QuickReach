import "server-only";
import { type Actor, decide } from "@/modules/access";
import { db } from "@/platform/db";
import { NotFoundError } from "@/platform/errors";
import { type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";
import { authorizeShopOrderAccess } from "./marketplace";

/**
 * The Business home's figures, read live from the database: nothing is
 * estimated or sample data. A branch manager or branch staff member sees only
 * their branch(es); the owner and business-wide roles see the whole business,
 * with a line per branch.
 *
 * Sales are what the business earned on delivered orders, after Deliverr's
 * commission: the "order_fulfilled" credits in the ledger, so they match the
 * Money page exactly. Days, weeks (from Monday) and months are Lagos time.
 */
export type SalesPeriod = { sales: MoneyDto; orders: number };

export type BranchPerformance = {
  branchId: string;
  branchName: string;
  today: SalesPeriod;
  week: SalesPeriod;
  waiting: number;
};

export type BusinessDashboard = {
  currency: string;
  /** True when the viewer sees only part of the business (their branch). */
  branchScoped: boolean;
  /** Null when the viewer's role doesn't include seeing payments. */
  sales: { today: SalesPeriod; week: SalesPeriod; month: SalesPeriod } | null;
  /** Paid orders placed today (any stage). */
  ordersPlacedToday: number;
  /** Paid orders waiting for the shop to accept. */
  waiting: number;
  preparing: number;
  /** Ready, or on the way to the customer. */
  readyOrOnTheWay: number;
  /** Null when the viewer's role doesn't include seeing deliveries. */
  deliveries: {
    /** Delivery jobs not yet finished (searching for a rider up to on the way). */
    active: number;
    /** Delivery jobs from the last 3 days waiting for the business to pay. */
    awaitingPayment: number;
  } | null;
  rating: { average: number | null; count: number };
  recentReviews: { rating: number; comment: string | null; at: Date }[];
  /** One line per branch, for business-wide viewers with payment access and more than one branch. */
  branches: BranchPerformance[];
};

const LAGOS_DAY = "date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'";
const LAGOS_WEEK = "date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'";
const LAGOS_MONTH = "date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'";
const ACTIVE_DELIVERY = ["searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit", "returning"];

export async function getBusinessDashboard(actor: Actor, organizationId: string): Promise<BusinessDashboard> {
  const branchIds = authorizeShopOrderAccess(actor, "orders.view", organizationId);
  const sql = db();
  const scoped = branchIds !== null;
  const inScope = sql.array(branchIds ?? []);
  const scope = { organizationId, branchId: branchIds ? branchIds[0] ?? null : null };
  const seesMoney = decide(actor, "payments.view", scope).allowed;
  const seesDeliveries = decide(actor, "deliveries.view", scope).allowed;

  const [org] = await sql<{ currency: string }[]>`
    select co.currency_code as currency from org.organizations o join geo.countries co on co.code = o.country_code where o.id = ${organizationId}`;
  if (!org) throw NotFoundError("organization");
  const currency = org.currency as CurrencyCode;
  const m = (minor: bigint | null | undefined) => toDto(money(minor ?? 0n, currency));

  // Sales credited to the business (legacy account) or its branches, per branch.
  const salesRows = !seesMoney ? [] : await sql<{ branch_id: string | null; today: bigint; week: bigint; month: bigint; today_n: number; week_n: number; month_n: number }[]>`
    select case when a.owner_type = 'branch' then a.owner_id end as branch_id,
           coalesce(sum(-e.amount_minor) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_DAY)}), 0)::bigint as today,
           coalesce(sum(-e.amount_minor) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_WEEK)}), 0)::bigint as week,
           coalesce(sum(-e.amount_minor) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_MONTH)}), 0)::bigint as month,
           count(distinct j.id) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_DAY)})::int as today_n,
           count(distinct j.id) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_WEEK)})::int as week_n,
           count(distinct j.id) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_MONTH)})::int as month_n
    from finance.ledger_journals j
    join finance.ledger_entries e on e.journal_id = j.id and e.amount_minor < 0
    join finance.ledger_accounts a on a.id = e.account_id and a.purpose = 'sales_payable' and a.currency = ${currency}
    where j.kind = 'order_fulfilled'
      and j.occurred_at >= least(${sql.unsafe(LAGOS_WEEK)}, ${sql.unsafe(LAGOS_MONTH)})
      and (
        (${!scoped} and a.owner_type = 'organization' and a.owner_id = ${organizationId})
        or (a.owner_type = 'branch' and a.owner_id in (select b.id from org.vendor_branches b where b.organization_id = ${organizationId}
              and (${!scoped} or b.id = any(${inScope}::uuid[]))))
      )
    group by 1`;

  const [counts] = await sql<{ placed_today: number; waiting: number; preparing: number; moving: number }[]>`
    select
      count(*) filter (where o.placed_at >= ${sql.unsafe(LAGOS_DAY)} and paid)::int as placed_today,
      count(*) filter (where o.status = 'pending' and paid)::int as waiting,
      count(*) filter (where o.status in ('confirmed', 'preparing'))::int as preparing,
      count(*) filter (where o.status = 'ready')::int as moving
    from (
      select o.*, exists (select 1 from finance.payment_intents i where i.order_id = o.id and i.status = 'successful') as paid
      from commerce.orders o
      where o.organization_id = ${organizationId} and o.channel = 'marketplace'
        and (${!scoped} or o.branch_id = any(${inScope}::uuid[]))
        and (o.status in ('pending', 'confirmed', 'preparing', 'ready') or o.placed_at >= ${sql.unsafe(LAGOS_DAY)})
    ) o`;

  const [deliveries] = !seesDeliveries ? [] : await sql<{ active: number; awaiting_payment: number }[]>`
    select count(*) filter (where d.status = any(${sql.array(ACTIVE_DELIVERY)}::text[]))::int as active,
           count(*) filter (where d.status = 'pending' and d.created_at > now() - interval '3 days')::int as awaiting_payment
    from logistics.deliveries d
    where d.organization_id = ${organizationId}
      and (${!scoped} or d.pickup_branch_id = any(${inScope}::uuid[]))
      and (d.status = 'pending' or d.status = any(${sql.array(ACTIVE_DELIVERY)}::text[]))`;

  const [rating] = await sql<{ average: string | null; n: number }[]>`
    select round(avg(r.rating)::numeric, 1)::text as average, count(*)::int as n
    from engagement.reviews r
    left join commerce.orders o on o.id = r.order_id
    where r.organization_id = ${organizationId} and r.target = 'vendor' and r.status = 'published'
      and (${!scoped} or o.branch_id = any(${inScope}::uuid[]))`;
  const recent = await sql<{ rating: number; comment: string | null; at: Date }[]>`
    select r.rating, r.comment, r.created_at as at
    from engagement.reviews r
    left join commerce.orders o on o.id = r.order_id
    where r.organization_id = ${organizationId} and r.target = 'vendor' and r.status = 'published'
      and (${!scoped} or o.branch_id = any(${inScope}::uuid[]))
    order by r.created_at desc limit 3`;

  const total = (k: "today" | "week" | "month") => salesRows.reduce((s, r) => s + BigInt(r[k]), 0n);
  const totalN = (k: "today_n" | "week_n" | "month_n") => salesRows.reduce((s, r) => s + r[k], 0);

  let branches: BranchPerformance[] = [];
  if (!scoped && seesMoney) {
    const list = await sql<{ id: string; name: string; waiting: number }[]>`
      select b.id, b.name,
             (select count(*)::int from commerce.orders o where o.branch_id = b.id and o.channel = 'marketplace' and o.status = 'pending'
                and exists (select 1 from finance.payment_intents i where i.order_id = o.id and i.status = 'successful')) as waiting
      from org.vendor_branches b where b.organization_id = ${organizationId} and b.is_active order by b.created_at`;
    if (list.length > 1) {
      branches = list.map((b) => {
        const row = salesRows.find((r) => r.branch_id === b.id);
        return {
          branchId: b.id,
          branchName: b.name,
          today: { sales: m(row ? BigInt(row.today) : 0n), orders: row?.today_n ?? 0 },
          week: { sales: m(row ? BigInt(row.week) : 0n), orders: row?.week_n ?? 0 },
          waiting: b.waiting,
        };
      });
    }
  }

  return {
    currency,
    branchScoped: scoped,
    sales: !seesMoney ? null : {
      today: { sales: m(total("today")), orders: totalN("today_n") },
      week: { sales: m(total("week")), orders: totalN("week_n") },
      month: { sales: m(total("month")), orders: totalN("month_n") },
    },
    ordersPlacedToday: counts?.placed_today ?? 0,
    waiting: counts?.waiting ?? 0,
    preparing: counts?.preparing ?? 0,
    readyOrOnTheWay: counts?.moving ?? 0,
    deliveries: !seesDeliveries ? null : { active: deliveries?.active ?? 0, awaitingPayment: deliveries?.awaiting_payment ?? 0 },
    rating: { average: rating?.average ? Number(rating.average) : null, count: rating?.n ?? 0 },
    recentReviews: recent.map((r) => ({ rating: r.rating, comment: r.comment, at: r.at })),
    branches,
  };
}
