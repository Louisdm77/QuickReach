import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db } from "@/platform/db";
import { ForbiddenError, NotFoundError } from "@/platform/errors";
import { type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";

/**
 * A rider's own numbers, read live from the database (nothing estimated):
 *
 * - Pay comes from the ledger's "rider_earning" credits, the same records the
 *   withdrawable balance is built from, so it includes jobs where the package
 *   was brought back (riders are paid for those too).
 * - Offers: every offer is a delivery_assignments row. Accepted means the
 *   rider took it; declined means they said no; missed means it ran out
 *   (release_reason 'no_answer'). Offers another rider took first, or that were
 *   cancelled, don't count against anyone.
 * - Completion: of the jobs the rider accepted, how many they finished. Jobs
 *   cancelled by the sender, business, customer or Deliverr don't count.
 *
 * Days, weeks (from Monday) and months are Lagos time. Rates cover the last
 * 30 days.
 */
export const STATS_WINDOW_DAYS = 30;

export type EarningsPeriod = { pay: MoneyDto; jobs: number };

export type RiderStats = {
  currency: string;
  memberSince: Date;
  lifetimeJobs: number;
  today: EarningsPeriod;
  week: EarningsPeriod;
  month: EarningsPeriod;
  /** The last 7 days, oldest first (today last). */
  lastSevenDays: { day: Date; pay: MoneyDto; jobs: number }[];
  offers: { accepted: number; declined: number; missed: number; acceptanceRate: number | null };
  jobs: { completed: number; handedBack: number; lateToPickup: number; completionRate: number | null };
  /** Share of each delivery fee the rider is paid in their city's current price list, in basis points. */
  riderShareBps: number | null;
};

const LAGOS_DAY = "date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'";
const LAGOS_WEEK = "date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'";
const LAGOS_MONTH = "date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'";
/** Releases that were the rider's own choice or doing (anything else was someone else's decision). */
const NOT_RIDERS_DOING = ["customer_reassignment", "released_by_admin", "arrival_timeout"];

function rate(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 100);
}

export async function getRiderStats(actor: Actor): Promise<RiderStats> {
  authorize(actor, "driver.earnings.view");
  const driverId = actor.driverId;
  if (!driverId) throw ForbiddenError("rider.not_a_rider");
  const sql = db();

  const [driver] = await sql<{ since: Date; currency: string; share: number | null }[]>`
    select coalesce(d.verified_at, d.created_at) as since, co.currency_code as currency,
           (select rs.rider_share_bps from pricing.rule_sets rs
             where rs.city_id = d.home_city_id and rs.service_area_id is null and rs.status = 'active' and rs.effective_from <= now()
             order by rs.effective_from desc limit 1) as share
    from fleet.drivers d
    join geo.cities c on c.id = d.home_city_id join geo.regions r on r.id = c.region_id join geo.countries co on co.code = r.country_code
    where d.id = ${driverId}`;
  if (!driver) throw NotFoundError("rider");
  const currency = driver.currency as CurrencyCode;
  const m = (minor: bigint | null | undefined) => toDto(money(minor ?? 0n, currency));

  const [pay, days, offers, outcomes, lifetime] = await Promise.all([
    sql<{ today: bigint; week: bigint; month: bigint; today_n: number; week_n: number; month_n: number }[]>`
      select coalesce(sum(-e.amount_minor) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_DAY)}), 0)::bigint as today,
             coalesce(sum(-e.amount_minor) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_WEEK)}), 0)::bigint as week,
             coalesce(sum(-e.amount_minor) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_MONTH)}), 0)::bigint as month,
             count(*) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_DAY)})::int as today_n,
             count(*) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_WEEK)})::int as week_n,
             count(*) filter (where j.occurred_at >= ${sql.unsafe(LAGOS_MONTH)})::int as month_n
      from finance.ledger_journals j
      join finance.ledger_entries e on e.journal_id = j.id and e.amount_minor < 0
      join finance.ledger_accounts a on a.id = e.account_id
      where j.kind = 'rider_earning' and a.owner_type = 'driver' and a.owner_id = ${driverId} and a.purpose = 'earnings_payable'
        and j.occurred_at >= least(${sql.unsafe(LAGOS_WEEK)}, ${sql.unsafe(LAGOS_MONTH)})`,
    sql<{ day: Date; pay: bigint; jobs: number }[]>`
      with days as (
        select generate_series(${sql.unsafe(LAGOS_DAY)} - interval '6 days', ${sql.unsafe(LAGOS_DAY)}, interval '1 day') as day
      )
      select days.day,
             coalesce(sum(-e.amount_minor), 0)::bigint as pay,
             count(e.id)::int as jobs
      from days
      left join finance.ledger_journals j on j.kind = 'rider_earning' and j.occurred_at >= days.day and j.occurred_at < days.day + interval '1 day'
      left join finance.ledger_entries e on e.journal_id = j.id and e.amount_minor < 0
        and e.account_id in (select a.id from finance.ledger_accounts a where a.owner_type = 'driver' and a.owner_id = ${driverId} and a.purpose = 'earnings_payable')
      group by days.day order by days.day`,
    sql<{ accepted: number; declined: number; missed: number }[]>`
      select count(*) filter (where a.accepted_at is not null)::int as accepted,
             count(*) filter (where a.status = 'declined')::int as declined,
             count(*) filter (where a.status = 'expired' and a.release_reason = 'no_answer')::int as missed
      from logistics.delivery_assignments a
      where a.driver_id = ${driverId} and a.offered_at > now() - make_interval(days => ${STATS_WINDOW_DAYS})`,
    sql<{ completed: number; handed_back: number; late: number }[]>`
      select count(*) filter (where a.status = 'completed')::int as completed,
             count(*) filter (where a.status = 'released' and coalesce(a.release_reason, '') <> all(${sql.array(NOT_RIDERS_DOING)}::text[]))::int as handed_back,
             count(*) filter (where a.status = 'released' and a.release_reason = 'arrival_timeout')::int as late
      from logistics.delivery_assignments a
      where a.driver_id = ${driverId} and a.accepted_at is not null and a.offered_at > now() - make_interval(days => ${STATS_WINDOW_DAYS})`,
    sql<{ n: number }[]>`
      select count(*)::int as n from logistics.deliveries
      where assigned_driver_id = ${driverId} and status in ('delivered', 'returned')`,
  ]);

  // "jobs" counts are earning credits: one per paid job.
  const p = pay[0];
  const o = offers[0] ?? { accepted: 0, declined: 0, missed: 0 };
  const c = outcomes[0] ?? { completed: 0, handed_back: 0, late: 0 };
  return {
    currency,
    memberSince: driver.since,
    lifetimeJobs: lifetime[0]?.n ?? 0,
    today: { pay: m(p?.today), jobs: p?.today_n ?? 0 },
    week: { pay: m(p?.week), jobs: p?.week_n ?? 0 },
    month: { pay: m(p?.month), jobs: p?.month_n ?? 0 },
    lastSevenDays: days.map((d) => ({ day: d.day, pay: m(d.pay), jobs: d.jobs })),
    offers: { accepted: o.accepted, declined: o.declined, missed: o.missed, acceptanceRate: rate(o.accepted, o.accepted + o.declined + o.missed) },
    jobs: {
      completed: c.completed,
      handedBack: c.handed_back,
      lateToPickup: c.late,
      completionRate: rate(c.completed, c.completed + c.handed_back + c.late),
    },
    riderShareBps: driver.share,
  };
}

export type RiderJobPay = {
  reference: string;
  at: Date;
  businessName: string;
  route: string;
  distanceKm: number | null;
  outcome: "delivered" | "returned";
  /** What the sender or business paid for the delivery. */
  fee: MoneyDto;
  /** What the rider earned for it. */
  pay: MoneyDto;
  /** Deliverr's part of the fee. */
  deliverr: MoneyDto;
};

/** The rider's paid jobs, newest first, with how each fee was split. */
export async function listRiderJobPay(actor: Actor, limit = 30): Promise<RiderJobPay[]> {
  authorize(actor, "driver.earnings.view");
  const driverId = actor.driverId;
  if (!driverId) throw ForbiddenError("rider.not_a_rider");
  const rows = await db()<{ reference: string; at: Date; business: string; pickup: string | null; dropoff: string | null; distance_m: number | null; status: string; fee: bigint; pay: bigint; currency: string }[]>`
    select d.reference, coalesce(d.delivered_at, d.status_changed_at) as at, o.display_name as business,
           (select coalesce(s.area, s.line1) from logistics.delivery_stops s where s.delivery_id = d.id and s.kind = 'pickup' limit 1) as pickup,
           (select coalesce(s.area, s.line1) from logistics.delivery_stops s where s.delivery_id = d.id and s.kind = 'dropoff' limit 1) as dropoff,
           q.distance_m, d.status, coalesce(d.fee_minor, 0) as fee, coalesce(d.rider_pay_minor, 0) as pay, d.currency
    from logistics.deliveries d
    join org.organizations o on o.id = d.organization_id
    left join pricing.price_quotes q on q.id = d.price_quote_id
    where d.assigned_driver_id = ${driverId} and d.status in ('delivered', 'returned')
    order by coalesce(d.delivered_at, d.status_changed_at) desc
    limit ${limit}`;
  return rows.map((r) => {
    const c = r.currency as CurrencyCode;
    const fee = BigInt(r.fee);
    const pay = BigInt(r.pay);
    return {
      reference: r.reference,
      at: r.at,
      businessName: r.business,
      route: `${r.pickup ?? "Pickup"} → ${r.dropoff ?? "Drop-off"}`,
      distanceKm: r.distance_m === null ? null : Math.round(r.distance_m / 100) / 10,
      outcome: r.status === "returned" ? "returned" : "delivered",
      fee: toDto(money(fee, c)),
      pay: toDto(money(pay, c)),
      deliverr: toDto(money(fee > pay ? fee - pay : 0n, c)),
    };
  });
}
