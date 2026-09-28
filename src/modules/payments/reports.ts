import "server-only";
import { type Actor, platformCityScope } from "@/modules/access";
import { db } from "@/platform/db";
import { ForbiddenError } from "@/platform/errors";
import { type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";

/**
 * The admin's money view: what came in, what went to riders, what QuickReach
 * kept, fees and refunds, per day and in total. Figures come from deliveries
 * (fees are earned when a delivery is completed) and from recorded payments,
 * refunds and payouts. All days are Lagos calendar days.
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
};

export type MoneyReport = {
  currency: CurrencyCode;
  days: DayFigures[];
  totals: Record<"today" | "last7" | "thisMonth", Omit<DayFigures, "day">>;
  owedToRiders: MoneyDto;
  refundsPending: MoneyDto;
  payouts: { at: Date; rider: string; amount: MoneyDto; note: string | null; recordedBy: string | null }[];
  refunds: { at: Date; reference: string; business: string; amount: MoneyDto; status: string; stuck: boolean }[];
};

const ZERO: Omit<DayFigures, "day"> = { requested: 0, delivered: 0, fees: 0n, riderPay: 0n, kept: 0n, collectedOnline: 0n, paymentFees: 0n, refunds: 0n, paidToRiders: 0n };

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
  };
}

export async function getMoneyReport(actor: Actor, dayCount = 31): Promise<MoneyReport> {
  const scope = platformCityScope(actor, "settlements.view");
  if (scope === "none") throw ForbiddenError("money.view_forbidden");
  const all = scope === "all";
  const cities = all ? [] : scope;
  const sql = db();
  const [cur] = await sql<{ currency: string }[]>`
    select co.currency_code as currency from geo.countries co where co.is_active order by co.code limit 1`;
  const currency = (cur?.currency ?? "NGN") as CurrencyCode;

  const rows = await sql<{ day: string; requested: number; delivered: number; fees: bigint; rider_pay: bigint; collected: bigint; pay_fees: bigint; refunds: bigint; paid_riders: bigint }[]>`
    with days as (
      select generate_series(
        (now() at time zone 'Africa/Lagos')::date - (${dayCount}::int - 1),
        (now() at time zone 'Africa/Lagos')::date, interval '1 day')::date as day
    ),
    scoped as (
      select d.* from logistics.deliveries d where ${all} or d.city_id = any(${sql.array(cities)}::uuid[])
    )
    select to_char(days.day, 'YYYY-MM-DD') as day,
      (select count(*)::int from scoped d where (d.created_at at time zone 'Africa/Lagos')::date = days.day) as requested,
      (select count(*)::int from scoped d where d.status = 'delivered' and (d.delivered_at at time zone 'Africa/Lagos')::date = days.day) as delivered,
      (select coalesce(sum(d.fee_minor), 0)::bigint from scoped d where d.status = 'delivered' and (d.delivered_at at time zone 'Africa/Lagos')::date = days.day) as fees,
      (select coalesce(sum(d.rider_pay_minor), 0)::bigint from scoped d where d.status = 'delivered' and (d.delivered_at at time zone 'Africa/Lagos')::date = days.day) as rider_pay,
      (select coalesce(sum(t.amount_minor), 0)::bigint from finance.payment_transactions t
         join finance.payment_intents i on i.id = t.payment_intent_id join scoped d on d.id = i.delivery_id
         where t.kind = 'charge' and t.status = 'succeeded' and (t.occurred_at at time zone 'Africa/Lagos')::date = days.day) as collected,
      (select coalesce(sum(t.provider_fee_minor), 0)::bigint from finance.payment_transactions t
         join finance.payment_intents i on i.id = t.payment_intent_id join scoped d on d.id = i.delivery_id
         where t.kind = 'charge' and t.status = 'succeeded' and (t.occurred_at at time zone 'Africa/Lagos')::date = days.day) as pay_fees,
      (select coalesce(sum(r.amount_minor), 0)::bigint from finance.refunds r
         join finance.payment_intents i on i.id = r.payment_intent_id join scoped d on d.id = i.delivery_id
         where r.status = 'succeeded' and (r.completed_at at time zone 'Africa/Lagos')::date = days.day) as refunds,
      (select coalesce(sum(p.amount_minor), 0)::bigint from finance.payouts p join fleet.drivers dr on dr.id = p.driver_id
         where p.status = 'paid' and (${all} or dr.home_city_id = any(${sql.array(cities)}::uuid[]))
           and (coalesce(p.completed_at, p.created_at) at time zone 'Africa/Lagos')::date = days.day) as paid_riders
    from days order by days.day desc`;

  const days: DayFigures[] = rows.map((r) => ({
    day: r.day,
    requested: r.requested,
    delivered: r.delivered,
    fees: r.fees,
    riderPay: r.rider_pay,
    kept: r.fees - r.rider_pay,
    collectedOnline: r.collected,
    paymentFees: r.pay_fees,
    refunds: r.refunds,
    paidToRiders: r.paid_riders,
  }));
  const today = days[0]?.day ?? "";
  const monthPrefix = today.slice(0, 7);
  const sum = (pick: (d: DayFigures) => boolean) => days.filter(pick).reduce((acc, d) => add(acc, d), ZERO);

  const [owed, pendingRefunds, payouts, refunds] = await Promise.all([
    sql<{ owed: bigint }[]>`
      select coalesce(sum(-b.balance_minor), 0)::bigint as owed from finance.account_balances b
      join finance.ledger_accounts a on a.id = b.account_id
      join fleet.drivers dr on dr.id = a.owner_id
      where a.owner_type = 'driver' and a.purpose = 'earnings_payable' and a.currency = ${currency}
        and (${all} or dr.home_city_id = any(${sql.array(cities)}::uuid[]))`,
    sql<{ total: bigint }[]>`
      select coalesce(sum(r.amount_minor), 0)::bigint as total from finance.refunds r
      join finance.payment_intents i on i.id = r.payment_intent_id join logistics.deliveries d on d.id = i.delivery_id
      where r.status in ('requested', 'processing', 'failed') and (${all} or d.city_id = any(${sql.array(cities)}::uuid[]))`,
    sql<{ at: Date; rider: string; amount: bigint; currency: string; note: string | null; recorded_by: string | null }[]>`
      select coalesce(p.completed_at, p.created_at) as at, u.display_name as rider, p.amount_minor as amount, p.currency, p.note,
             rb.display_name as recorded_by
      from finance.payouts p join fleet.drivers dr on dr.id = p.driver_id join identity.users u on u.id = dr.user_id
      left join identity.users rb on rb.id = p.recorded_by
      where p.status = 'paid' and (${all} or dr.home_city_id = any(${sql.array(cities)}::uuid[]))
      order by p.created_at desc limit 50`,
    sql<{ at: Date; reference: string; business: string; amount: bigint; currency: string; status: string; stuck: boolean }[]>`
      select r.created_at as at, d.reference, o.display_name as business, r.amount_minor as amount, r.currency, r.status,
             (r.status = 'failed' or (r.status in ('requested', 'processing') and r.created_at < now() - interval '3 days')) as stuck
      from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id
      join logistics.deliveries d on d.id = i.delivery_id join org.organizations o on o.id = d.organization_id
      where (${all} or d.city_id = any(${sql.array(cities)}::uuid[]))
      order by stuck desc, r.created_at desc limit 50`,
  ]);

  return {
    currency,
    days,
    totals: {
      today: sum((d) => d.day === today),
      last7: sum((d) => days.indexOf(d) < 7),
      thisMonth: sum((d) => d.day.startsWith(monthPrefix)),
    },
    owedToRiders: toDto(money(owed[0]?.owed ?? 0n, currency)),
    refundsPending: toDto(money(pendingRefunds[0]?.total ?? 0n, currency)),
    payouts: payouts.map((p) => ({ at: p.at, rider: p.rider, amount: toDto(money(p.amount, p.currency as CurrencyCode)), note: p.note, recordedBy: p.recorded_by })),
    refunds: refunds.map((r) => ({ at: r.at, reference: r.reference, business: r.business, amount: toDto(money(r.amount, r.currency as CurrencyCode)), status: r.status, stuck: r.stuck })),
  };
}
