import "server-only";
import { type Actor, platformCityScope } from "@/modules/access";
import { db } from "@/platform/db";
import { ForbiddenError, ValidationError } from "@/platform/errors";
import { type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";

/**
 * The admin's money view: what came in, what went to riders and businesses,
 * what Dehlivar kept, fees and refunds, per day and in total. Figures come
 * from deliveries (fees are earned when a delivery is completed), customers'
 * orders (item money is the business's once delivered) and from recorded
 * payments, refunds and payouts. All days are Lagos calendar days.
 */
export type DayFigures = {
  day: string; // YYYY-MM-DD
  requested: number;
  delivered: number;
  fees: bigint;
  riderPay: bigint;
  kept: bigint;
  collectedOnline: bigint;
  paymentFees: bigint;
  refunds: bigint;
  paidToRiders: bigint;
  /** Item money from customers' orders delivered that day (the businesses', less the commission). */
  itemSales: bigint;
  /** Dehlivar's commission on those item sales. */
  commission: bigint;
  paidToBusinesses: bigint;
};

export type MoneyReport = {
  currency: CurrencyCode;
  days: DayFigures[];
  /** today / last7 / thisMonth count back from the last day; range is every day in the report. */
  totals: Record<"today" | "last7" | "thisMonth" | "range", Omit<DayFigures, "day">>;
  /** First and last day covered (YYYY-MM-DD). */
  from: string;
  to: string;
  owedToRiders: MoneyDto;
  owedToBusinesses: MoneyDto;
  /** Paid by customers for orders not delivered yet: not Dehlivar's, not the business's yet. */
  heldForOrders: MoneyDto;
  refundsPending: MoneyDto;
  payouts: { at: Date; to: string; kind: "rider" | "business"; amount: MoneyDto; note: string | null; recordedBy: string | null }[];
  refunds: { at: Date; reference: string; business: string; amount: MoneyDto; status: string; stuck: boolean }[];
};

const ZERO: Omit<DayFigures, "day"> = { requested: 0, delivered: 0, fees: 0n, riderPay: 0n, kept: 0n, collectedOnline: 0n, paymentFees: 0n, refunds: 0n, paidToRiders: 0n, itemSales: 0n, commission: 0n, paidToBusinesses: 0n };

function add(a: Omit<DayFigures, "day">, b: Omit<DayFigures, "day">): Omit<DayFigures, "day"> {
  return {
    requested: a.requested + b.requested,
    delivered: a.delivered + b.delivered,
    fees: a.fees + b.fees,
    riderPay: a.riderPay + b.riderPay,
    kept: a.kept + b.kept,
    collectedOnline: a.collectedOnline + b.collectedOnline,
    paymentFees: a.paymentFees + b.paymentFees,
    refunds: a.refunds + b.refunds,
    paidToRiders: a.paidToRiders + b.paidToRiders,
    itemSales: a.itemSales + b.itemSales,
    commission: a.commission + b.commission,
    paidToBusinesses: a.paidToBusinesses + b.paidToBusinesses,
  };
}

/** The last N days up to today, or an exact range of days (YYYY-MM-DD, Lagos days, at most a year). */
export type ReportRange = number | { from: string; to: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function getMoneyReport(actor: Actor, range: ReportRange = 31): Promise<MoneyReport> {
  const scope = platformCityScope(actor, "settlements.view");
  if (scope === "none") throw ForbiddenError("money.view_forbidden");
  let dayCount = 31;
  let from: string | null = null;
  let to: string | null = null;
  if (typeof range === "number") {
    dayCount = Math.min(Math.max(Math.trunc(range), 1), 366);
  } else {
    if (!DAY.test(range.from) || !DAY.test(range.to) || Number.isNaN(Date.parse(range.from)) || Number.isNaN(Date.parse(range.to))) {
      throw ValidationError("report.dates", "Choose the dates again.", [{ field: "from", issue: "Not a date." }]);
    }
    if (range.from > range.to) throw ValidationError("report.order", "The start date is after the end date.", [{ field: "from", issue: "After the end date." }]);
    if ((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 > 365) throw ValidationError("report.too_long", "Choose at most one year at a time.", [{ field: "from", issue: "Too long." }]);
    from = range.from;
    to = range.to;
  }
  const ranged = from !== null;
  const all = scope === "all";
  const cities = all ? [] : scope;
  const sql = db();
  const [cur] = await sql<{ currency: string }[]>`
    select co.currency_code as currency from geo.countries co where co.is_active order by co.code limit 1`;
  const currency = (cur?.currency ?? "NGN") as CurrencyCode;

  const rows = await sql<{ day: string; requested: number; delivered: number; fees: bigint; rider_pay: bigint; collected: bigint; pay_fees: bigint; refunds: bigint; paid_riders: bigint; item_sales: bigint; commission: bigint; paid_businesses: bigint }[]>`
    with bounds as (
      select coalesce(${from}::date, (now() at time zone 'Africa/Lagos')::date - (${dayCount}::int - 1)) as first_day,
             coalesce(${to}::date, (now() at time zone 'Africa/Lagos')::date) as last_day
    ),
    since as (select (b.first_day::timestamp at time zone 'Africa/Lagos') as ts from bounds b),
    days as (
      select generate_series((select first_day from bounds), (select last_day from bounds), interval '1 day')::date as day
    ),
    scoped as materialized (
      select d.id, d.status, d.created_at, d.delivered_at, d.fee_minor, d.rider_pay_minor from logistics.deliveries d
      where (${all} or d.city_id = any(${sql.array(cities)}::uuid[]))
        and (d.created_at >= (select ts from since) or d.delivered_at >= (select ts from since))
    ),
    scoped_orders as materialized (
      select o.id, o.status, o.channel, o.status_changed_at, o.subtotal_minor, o.discount_minor,
             (((o.subtotal_minor - o.discount_minor) * coalesce((q.breakdown ->> 'commissionBps')::int, 0) + 5000) / 10000)::bigint as commission_minor
      from commerce.orders o
      join org.vendor_branches b on b.id = o.branch_id
      left join pricing.price_quotes q on q.id = o.price_quote_id
      where ${all} or b.city_id = any(${sql.array(cities)}::uuid[])
    ),
    scoped_intents as materialized (
      select i.id from finance.payment_intents i
      where (${all} and (i.delivery_id is not null or i.order_id is not null))
         or i.delivery_id in (select d.id from logistics.deliveries d where d.city_id = any(${sql.array(cities)}::uuid[]))
         or i.order_id in (select id from scoped_orders)
    ),
    requested as (
      select (created_at at time zone 'Africa/Lagos')::date as day, count(*)::int as n from scoped group by 1
    ),
    delivered as (
      select (delivered_at at time zone 'Africa/Lagos')::date as day, count(*)::int as n,
             sum(fee_minor)::bigint as fees, sum(coalesce(rider_pay_minor, 0))::bigint as rider_pay
      from scoped where status = 'delivered' and delivered_at is not null group by 1
    ),
    charges as (
      select (t.occurred_at at time zone 'Africa/Lagos')::date as day, sum(t.amount_minor)::bigint as collected, sum(coalesce(t.provider_fee_minor, 0))::bigint as fees
      from finance.payment_transactions t join scoped_intents i on i.id = t.payment_intent_id
      where t.kind = 'charge' and t.status = 'succeeded' and t.occurred_at >= (select ts from since) group by 1
    ),
    refunded as (
      select (r.completed_at at time zone 'Africa/Lagos')::date as day, sum(r.amount_minor)::bigint as total
      from finance.refunds r join scoped_intents i on i.id = r.payment_intent_id
      where r.status = 'succeeded' and r.completed_at >= (select ts from since) group by 1
    ),
    rider_payouts as (
      select (coalesce(p.completed_at, p.created_at) at time zone 'Africa/Lagos')::date as day, sum(p.amount_minor)::bigint as total
      from finance.payouts p join fleet.drivers dr on dr.id = p.driver_id
      where p.status = 'paid' and (${all} or dr.home_city_id = any(${sql.array(cities)}::uuid[]))
        and coalesce(p.completed_at, p.created_at) >= (select ts from since) group by 1
    ),
    sales as (
      select (status_changed_at at time zone 'Africa/Lagos')::date as day, sum(subtotal_minor - discount_minor)::bigint as total,
             sum(commission_minor)::bigint as commission
      from scoped_orders where status = 'fulfilled' and channel = 'marketplace' and status_changed_at >= (select ts from since) group by 1
    ),
    business_payouts as (
      select (coalesce(p.completed_at, p.created_at) at time zone 'Africa/Lagos')::date as day, sum(p.amount_minor)::bigint as total
      from finance.payouts p
      where p.status = 'paid' and p.recipient_type in ('organization', 'branch') and coalesce(p.completed_at, p.created_at) >= (select ts from since)
        and (${all} or (p.recipient_type = 'branch' and exists (select 1 from org.vendor_branches vb where vb.id = p.branch_id and vb.city_id = any(${sql.array(cities)}::uuid[])))
          or (p.recipient_type = 'organization' and exists (select 1 from org.vendor_branches vb where vb.organization_id = p.organization_id and vb.city_id = any(${sql.array(cities)}::uuid[]))))
      group by 1
    )
    select to_char(days.day, 'YYYY-MM-DD') as day,
      coalesce(rq.n, 0) as requested, coalesce(dl.n, 0) as delivered, coalesce(dl.fees, 0)::bigint as fees, coalesce(dl.rider_pay, 0)::bigint as rider_pay,
      coalesce(ch.collected, 0)::bigint as collected, coalesce(ch.fees, 0)::bigint as pay_fees, coalesce(rf.total, 0)::bigint as refunds,
      coalesce(rp.total, 0)::bigint as paid_riders, coalesce(sa.total, 0)::bigint as item_sales, coalesce(sa.commission, 0)::bigint as commission,
      coalesce(bp.total, 0)::bigint as paid_businesses
    from days
    left join requested rq on rq.day = days.day
    left join delivered dl on dl.day = days.day
    left join charges ch on ch.day = days.day
    left join refunded rf on rf.day = days.day
    left join rider_payouts rp on rp.day = days.day
    left join sales sa on sa.day = days.day
    left join business_payouts bp on bp.day = days.day
    order by days.day desc`;

  const days: DayFigures[] = rows.map((r) => ({
    day: r.day,
    requested: r.requested,
    delivered: r.delivered,
    fees: r.fees,
    riderPay: r.rider_pay,
    // What Dehlivar keeps: delivery and service fees less riders' pay, plus commission on shop sales.
    kept: r.fees - r.rider_pay + r.commission,
    collectedOnline: r.collected,
    paymentFees: r.pay_fees,
    refunds: r.refunds,
    paidToRiders: r.paid_riders,
    itemSales: r.item_sales,
    commission: r.commission,
    paidToBusinesses: r.paid_businesses,
  }));
  const today = days[0]?.day ?? "";
  const monthPrefix = today.slice(0, 7);
  const sum = (pick: (d: DayFigures) => boolean) => days.filter(pick).reduce((acc, d) => add(acc, d), ZERO);

  const [owed, owedBusinesses, held, pendingRefunds, payouts, refunds] = await Promise.all([
    sql<{ owed: bigint }[]>`
      select coalesce(sum(-b.balance_minor), 0)::bigint as owed from finance.account_balances b
      join finance.ledger_accounts a on a.id = b.account_id
      join fleet.drivers dr on dr.id = a.owner_id
      where a.owner_type = 'driver' and a.purpose = 'earnings_payable' and a.currency = ${currency}
        and (${all} or dr.home_city_id = any(${sql.array(cities)}::uuid[]))`,
    sql<{ owed: bigint }[]>`
      select coalesce(sum(-bal.balance_minor), 0)::bigint as owed from finance.account_balances bal
      join finance.ledger_accounts a on a.id = bal.account_id
      left join org.vendor_branches branch on a.owner_type = 'branch' and a.owner_id = branch.id
      where a.owner_type in ('organization', 'branch') and a.purpose = 'sales_payable' and a.currency = ${currency}
        and (${all} or (a.owner_type = 'organization' and exists (select 1 from org.vendor_branches vb where vb.organization_id = a.owner_id and vb.city_id = any(${sql.array(cities)}::uuid[])))
          or (a.owner_type = 'branch' and branch.city_id = any(${sql.array(cities)}::uuid[])))`,
    sql<{ total: bigint }[]>`
      select coalesce(sum(o.subtotal_minor - o.discount_minor), 0)::bigint as total from commerce.orders o
      join org.vendor_branches b on b.id = o.branch_id
      where o.channel = 'marketplace' and o.status in ('pending', 'confirmed', 'preparing', 'ready') and o.currency = ${currency}
        and exists (select 1 from finance.payment_intents i where i.order_id = o.id and i.status = 'successful')
        and (${all} or b.city_id = any(${sql.array(cities)}::uuid[]))`,
    sql<{ total: bigint }[]>`
      select coalesce(sum(r.amount_minor), 0)::bigint as total from finance.refunds r
      join finance.payment_intents i on i.id = r.payment_intent_id
      left join logistics.deliveries d on d.id = i.delivery_id
      left join commerce.orders o on o.id = i.order_id left join org.vendor_branches b on b.id = o.branch_id
      where r.status in ('requested', 'processing', 'failed') and (${all} or coalesce(d.city_id, b.city_id) = any(${sql.array(cities)}::uuid[]))`,
    sql<{ at: Date; to: string; kind: "rider" | "business"; amount: bigint; currency: string; note: string | null; recorded_by: string | null }[]>`
      select coalesce(p.completed_at, p.created_at) as at, coalesce(u.display_name, case when p.branch_id is not null then org.display_name || ' — ' || branch.name else org.display_name end, 'Unknown') as to,
             case when p.driver_id is not null then 'rider' else 'business' end as kind,
             p.amount_minor as amount, p.currency, p.note, rb.display_name as recorded_by
      from finance.payouts p
      left join fleet.drivers dr on dr.id = p.driver_id left join identity.users u on u.id = dr.user_id
      left join org.organizations org on org.id = p.organization_id and p.driver_id is null
      left join org.vendor_branches branch on branch.id = p.branch_id
      left join identity.users rb on rb.id = p.recorded_by
      where p.status = 'paid'
        and (${all} or dr.home_city_id = any(${sql.array(cities)}::uuid[])
             or (p.branch_id is not null and exists (select 1 from org.vendor_branches vb where vb.id = p.branch_id and vb.city_id = any(${sql.array(cities)}::uuid[])))
             or (p.branch_id is null and exists (select 1 from org.vendor_branches vb where vb.organization_id = org.id and vb.city_id = any(${sql.array(cities)}::uuid[]))))
        ${ranged ? sql`and coalesce(p.completed_at, p.created_at) >= (${from}::date::timestamp at time zone 'Africa/Lagos') and coalesce(p.completed_at, p.created_at) < ((${to}::date + 1)::timestamp at time zone 'Africa/Lagos')` : sql``}
      order by p.created_at desc limit ${ranged ? 1000 : 50}`,
    sql<{ at: Date; reference: string; business: string; amount: bigint; currency: string; status: string; stuck: boolean }[]>`
      select r.created_at as at, coalesce(o.reference, d.reference) as reference, org.display_name as business, r.amount_minor as amount, r.currency, r.status,
             (r.status = 'failed' or (r.status in ('requested', 'processing') and r.created_at < now() - interval '3 days')) as stuck
      from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id
      left join logistics.deliveries d on d.id = i.delivery_id
      left join commerce.orders o on o.id = i.order_id left join org.vendor_branches b on b.id = o.branch_id
      join org.organizations org on org.id = coalesce(o.organization_id, d.organization_id)
      where (${all} or coalesce(d.city_id, b.city_id) = any(${sql.array(cities)}::uuid[]))
        ${ranged ? sql`and r.created_at >= (${from}::date::timestamp at time zone 'Africa/Lagos') and r.created_at < ((${to}::date + 1)::timestamp at time zone 'Africa/Lagos')` : sql``}
      order by stuck desc, r.created_at desc limit ${ranged ? 1000 : 50}`,
  ]);

  return {
    currency,
    days,
    totals: {
      today: sum((d) => d.day === today),
      last7: sum((d) => days.indexOf(d) < 7),
      thisMonth: sum((d) => d.day.startsWith(monthPrefix)),
      range: sum(() => true),
    },
    from: days.at(-1)?.day ?? "",
    to: days[0]?.day ?? "",
    owedToRiders: toDto(money(owed[0]?.owed ?? 0n, currency)),
    owedToBusinesses: toDto(money(owedBusinesses[0]?.owed ?? 0n, currency)),
    heldForOrders: toDto(money(held[0]?.total ?? 0n, currency)),
    refundsPending: toDto(money(pendingRefunds[0]?.total ?? 0n, currency)),
    payouts: payouts.map((p) => ({ at: p.at, to: p.to, kind: p.kind, amount: toDto(money(p.amount, p.currency as CurrencyCode)), note: p.note, recordedBy: p.recorded_by })),
    refunds: refunds.map((r) => ({ at: r.at, reference: r.reference, business: r.business, amount: toDto(money(r.amount, r.currency as CurrencyCode)), status: r.status, stuck: r.stuck })),
  };
}
