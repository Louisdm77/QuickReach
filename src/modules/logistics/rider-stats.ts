import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db } from "@/platform/db";
import { ForbiddenError, NotFoundError } from "@/platform/errors";
import { type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";
import { releaseReasonLabel } from "./rider-jobs";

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
 *   cancelled by the sender, business, customer or Dehlivar don't count.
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
  /** Dehlivar's part of the fee. */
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

// ------------------------------------------------------------ one past job

export type RiderJobDetail = {
  reference: string;
  businessName: string;
  outcome: "delivered" | "returned" | "in_progress" | "handed_back" | "cancelled";
  /** Why it left the rider, when it did. */
  releaseReason: string | null;
  pickup: { area: string | null; line1: string; landmark: string | null };
  dropoff: { area: string | null; line1: string; landmark: string | null };
  distanceKm: number | null;
  /** What happened while the job was the rider's, in order. */
  timeline: { at: Date; label: string }[];
  /** Fee split, only for jobs the rider was paid for. */
  pay: { fee: MoneyDto; pay: MoneyDto; deliverr: MoneyDto } | null;
  proofPhotoTaken: boolean;
  /** The customer's rating of the rider for this job, if they left one. */
  rating: { stars: number; comment: string | null } | null;
};

const STATUS_STEP: Record<string, string> = {
  at_pickup: "Arrived at the pickup",
  picked_up: "Picked up the package",
  in_transit: "On the way to the drop-off",
  delivered: "Delivered",
  failed: "Couldn't deliver",
  returning: "Bringing the package back",
  returned: "Returned to the sender",
  cancelled: "Cancelled",
};

/**
 * One job the rider took: route, what happened and when, and the pay. Only
 * jobs this rider accepted can be opened; any other reference is "not found".
 * No phone numbers or names of senders and receivers are included.
 */
export async function getRiderJob(actor: Actor, reference: string): Promise<RiderJobDetail> {
  authorize(actor, "driver.jobs.view");
  const driverId = actor.driverId;
  if (!driverId) throw ForbiddenError("rider.not_a_rider");
  const sql = db();
  const [job] = await sql<{
    delivery_id: string; reference: string; business: string; delivery_status: string; currency: string;
    fee: bigint; pay: bigint; distance_m: number | null;
    a_status: string; release_reason: string | null; offered_at: Date; accepted_at: Date; on_way_at: Date | null; ended_at: Date | null;
  }[]>`
    select d.id as delivery_id, d.reference, case when o.slug = 'personal-sends' then 'Personal send' else o.display_name end as business,
           d.status as delivery_status, d.currency, coalesce(d.fee_minor, 0) as fee, coalesce(d.rider_pay_minor, 0) as pay, q.distance_m,
           a.status as a_status, a.release_reason, a.offered_at, a.accepted_at, a.on_way_at, a.ended_at
    from logistics.delivery_assignments a
    join logistics.deliveries d on d.id = a.delivery_id
    join org.organizations o on o.id = d.organization_id
    left join pricing.price_quotes q on q.id = d.price_quote_id
    where a.driver_id = ${driverId} and d.reference = ${reference} and a.accepted_at is not null
    order by a.accepted_at desc limit 1`;
  if (!job) throw NotFoundError("delivery");
  // The job's end and its last status are written together, the status a moment later.
  const until = job.ended_at ?? new Date();

  const [stops, steps, proof, review] = await Promise.all([
    sql<{ kind: string; area: string | null; line1: string; landmark: string | null }[]>`
      select kind, area, line1, landmark from logistics.delivery_stops where delivery_id = ${job.delivery_id} and kind in ('pickup', 'dropoff')`,
    sql<{ to_status: string; at: Date }[]>`
      select to_status, occurred_at as at from logistics.delivery_status_history
      where delivery_id = ${job.delivery_id} and occurred_at >= ${job.accepted_at} and occurred_at <= ${until}::timestamptz + interval '5 seconds'
      order by occurred_at`,
    sql<{ n: number }[]>`select count(*)::int as n from logistics.proof_of_delivery where delivery_id = ${job.delivery_id} and captured_by_driver_id = ${driverId}`,
    sql<{ rating: number; comment: string | null }[]>`
      select rating, comment from engagement.reviews
      where delivery_id = ${job.delivery_id} and target = 'driver' and driver_id = ${driverId} and status = 'published' limit 1`,
  ]);

  const outcome: RiderJobDetail["outcome"] =
    job.a_status === "completed" ? (job.delivery_status === "returned" ? "returned" : "delivered")
      : job.a_status === "released" ? "handed_back" : job.a_status === "cancelled" ? "cancelled" : "in_progress";
  const timeline: { at: Date; label: string }[] = [
    { at: job.offered_at, label: "Job offered to you" },
    { at: job.accepted_at, label: "You accepted" },
  ];
  if (job.on_way_at) timeline.push({ at: job.on_way_at, label: "On your way to the pickup" });
  for (const s of steps) {
    const label = STATUS_STEP[s.to_status];
    if (label) timeline.push({ at: s.at, label });
  }
  if (outcome === "handed_back" && job.ended_at) timeline.push({ at: job.ended_at, label: "The job left you" });
  timeline.sort((a, b) => a.at.getTime() - b.at.getTime());

  const c = job.currency as CurrencyCode;
  const fee = BigInt(job.fee);
  const pay = BigInt(job.pay);
  const paid = outcome === "delivered" || outcome === "returned";
  const stop = (kind: string) => {
    const s = stops.find((x) => x.kind === kind);
    return { area: s?.area ?? null, line1: s?.line1 ?? "", landmark: s?.landmark ?? null };
  };
  return {
    reference: job.reference,
    businessName: job.business,
    outcome,
    releaseReason: outcome === "handed_back" ? releaseReasonLabel(job.release_reason) : null,
    pickup: stop("pickup"),
    dropoff: stop("dropoff"),
    distanceKm: job.distance_m === null ? null : Math.round(job.distance_m / 100) / 10,
    timeline,
    pay: paid ? { fee: toDto(money(fee, c)), pay: toDto(money(pay, c)), deliverr: toDto(money(fee > pay ? fee - pay : 0n, c)) } : null,
    proofPhotoTaken: (proof[0]?.n ?? 0) > 0,
    rating: review[0] ? { stars: review[0].rating, comment: review[0].comment } : null,
  };
}

/** One week (Monday to Sunday, Lagos time) of a rider's money, read from the ledger. */
export type RiderStatement = {
  currency: string;
  /** Monday of the week, as YYYY-MM-DD. */
  week: string;
  weekStart: Date;
  weekEnd: Date;
  /** The Monday before and after, or null when there is nothing to go to (before joining, or the future). */
  previousWeek: string | null;
  nextWeek: string | null;
  isCurrentWeek: boolean;
  /** What Dehlivar owed the rider at the start and end of the week (or now, for the current week). Includes pay still settling. */
  openingBalance: MoneyDto;
  closingBalance: MoneyDto;
  earned: MoneyDto;
  paidJobs: number;
  withdrawn: MoneyDto;
  /** Withdrawals that failed or were reversed, put back on the balance this week. */
  returned: MoneyDto;
  /** Anything else on the account (for example a correction by Dehlivar), plus or minus. */
  other: MoneyDto;
  days: { day: Date; pay: MoneyDto; jobs: number }[];
  withdrawals: { at: Date; amount: MoneyDto; status: "processing" | "paid" | "failed" | "reversed"; to: string | null }[];
};

const MONDAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A rider's statement for the week containing `week` (any YYYY-MM-DD; it is
 * moved to that week's Monday). Defaults to this week. Opening balance plus
 * the week's movements always equals the closing balance.
 */
export async function getRiderStatement(actor: Actor, week?: string): Promise<RiderStatement> {
  authorize(actor, "driver.earnings.view");
  const driverId = actor.driverId;
  if (!driverId) throw ForbiddenError("rider.not_a_rider");
  const sql = db();
  const asked = week && MONDAY.test(week) && !Number.isNaN(Date.parse(`${week}T00:00:00Z`)) ? week : null;

  const [w] = await sql<{ week: string; start: Date; end: Date; now_week: string; joined_week: string; currency: string }[]>`
    with t as (
      select date_trunc('week', coalesce(${asked}::date, (now() at time zone 'Africa/Lagos')::date))::date as monday,
             date_trunc('week', (now() at time zone 'Africa/Lagos')::date)::date as now_monday
    )
    select to_char(least(t.monday, t.now_monday), 'YYYY-MM-DD') as week,
           (least(t.monday, t.now_monday)::timestamp at time zone 'Africa/Lagos') as start,
           ((least(t.monday, t.now_monday) + 7)::timestamp at time zone 'Africa/Lagos') as end,
           to_char(t.now_monday, 'YYYY-MM-DD') as now_week,
           to_char(date_trunc('week', (d.created_at at time zone 'Africa/Lagos')::date)::date, 'YYYY-MM-DD') as joined_week,
           co.currency_code as currency
    from t, fleet.drivers d
    join geo.cities c on c.id = d.home_city_id join geo.regions r on r.id = c.region_id join geo.countries co on co.code = r.country_code
    where d.id = ${driverId}`;
  if (!w) throw NotFoundError("rider");
  const currency = w.currency as CurrencyCode;
  const m = (minor: bigint | null | undefined) => toDto(money(minor ?? 0n, currency));
  const isCurrentWeek = w.week === w.now_week;
  // The ledger stores the rider's balance as a credit (negative amount) on their earnings account.
  const account = sql`(select a.id from finance.ledger_accounts a where a.owner_type = 'driver' and a.owner_id = ${driverId} and a.purpose = 'earnings_payable')`;

  const [sums, days, payouts] = await Promise.all([
    sql<{ opening: bigint; earned: bigint; jobs: number; withdrawn: bigint; returned: bigint; other: bigint; closing: bigint }[]>`
      select coalesce(sum(-e.amount_minor) filter (where j.occurred_at < ${w.start}), 0)::bigint as opening,
             coalesce(sum(-e.amount_minor) filter (where j.occurred_at >= ${w.start} and j.occurred_at < ${w.end} and j.kind = 'rider_earning'), 0)::bigint as earned,
             count(*) filter (where j.occurred_at >= ${w.start} and j.occurred_at < ${w.end} and j.kind = 'rider_earning' and e.amount_minor < 0)::int as jobs,
             coalesce(sum(e.amount_minor) filter (where j.occurred_at >= ${w.start} and j.occurred_at < ${w.end} and j.kind = 'rider_payout'), 0)::bigint as withdrawn,
             coalesce(sum(-e.amount_minor) filter (where j.occurred_at >= ${w.start} and j.occurred_at < ${w.end} and j.kind = 'payout_reversal'), 0)::bigint as returned,
             coalesce(sum(-e.amount_minor) filter (where j.occurred_at >= ${w.start} and j.occurred_at < ${w.end} and j.kind not in ('rider_earning', 'rider_payout', 'payout_reversal')), 0)::bigint as other,
             coalesce(sum(-e.amount_minor) filter (where j.occurred_at < ${w.end}), 0)::bigint as closing
      from finance.ledger_entries e
      join finance.ledger_journals j on j.id = e.journal_id
      where e.account_id in ${account}`,
    sql<{ day: Date; pay: bigint; jobs: number }[]>`
      with days as (
        select (d::date::timestamp at time zone 'Africa/Lagos') as day
        from generate_series(${w.week}::date, ${w.week}::date + 6, interval '1 day') d
      )
      select days.day, coalesce(sum(-e.amount_minor), 0)::bigint as pay, count(e.id)::int as jobs
      from days
      left join finance.ledger_journals j on j.kind = 'rider_earning' and j.occurred_at >= days.day and j.occurred_at < days.day + interval '1 day'
      left join finance.ledger_entries e on e.journal_id = j.id and e.amount_minor < 0 and e.account_id in ${account}
      group by days.day order by days.day`,
    sql<{ at: Date; amount: bigint; status: string; bank: string | null; last4: string | null }[]>`
      select p.created_at as at, p.amount_minor as amount, p.status, a.bank_name as bank, a.account_last4 as last4
      from finance.payouts p
      left join finance.payout_accounts a on a.id = p.payout_account_id
      where p.driver_id = ${driverId} and p.created_at >= ${w.start} and p.created_at < ${w.end}
      order by p.created_at`,
  ]);

  const s = sums[0];
  const shift = (monday: string, by: number) => {
    const d = new Date(`${monday}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + by);
    return d.toISOString().slice(0, 10);
  };
  const previous = shift(w.week, -7);
  return {
    currency,
    week: w.week,
    weekStart: w.start,
    weekEnd: w.end,
    previousWeek: previous >= w.joined_week ? previous : null,
    nextWeek: isCurrentWeek ? null : shift(w.week, 7),
    isCurrentWeek,
    openingBalance: m(s?.opening),
    closingBalance: m(s?.closing),
    earned: m(s?.earned),
    paidJobs: s?.jobs ?? 0,
    withdrawn: m(s?.withdrawn),
    returned: m(s?.returned),
    other: m(s?.other),
    days: days.map((d) => ({ day: d.day, pay: m(d.pay), jobs: d.jobs })),
    withdrawals: payouts.map((p) => ({
      at: p.at,
      amount: m(p.amount),
      status: p.status === "pending" ? "processing" : (p.status as "paid" | "failed" | "reversed"),
      to: p.bank ? `${p.bank} ••••${p.last4}` : null,
    })),
  };
}

/** Where the work is in the rider's city: area names and counts only, never addresses or people. */
export type RiderBusyAreas = {
  cityName: string;
  /** Jobs waiting for a rider right now, by pickup area (busiest first). */
  waitingNow: { area: string; jobs: number }[];
  waitingTotal: number;
  /** The hour being looked at, in Lagos time (0 to 23). */
  hour: number;
  /** Pickup areas with the most jobs at this time of day (this hour and the next) over the last 4 weeks. */
  usuallyBusy: { area: string; jobs: number }[];
};

export const BUSY_LOOKBACK_DAYS = 28;

export async function getRiderBusyAreas(actor: Actor): Promise<RiderBusyAreas> {
  authorize(actor, "driver.earnings.view");
  const driverId = actor.driverId;
  if (!driverId) throw ForbiddenError("rider.not_a_rider");
  const sql = db();
  const [rider] = await sql<{ city_id: string; city: string; hour: number }[]>`
    select d.home_city_id as city_id, c.name as city, extract(hour from now() at time zone 'Africa/Lagos')::int as hour
    from fleet.drivers d join geo.cities c on c.id = d.home_city_id where d.id = ${driverId}`;
  if (!rider) throw NotFoundError("rider");
  const area = sql`coalesce(nullif(trim((select s.area from logistics.delivery_stops s where s.delivery_id = d.id and s.kind = 'pickup' limit 1)), ''), 'Other areas')`;

  const [waiting, usual] = await Promise.all([
    sql<{ area: string; jobs: number; total: number }[]>`
      select ${area} as area, count(*)::int as jobs, (sum(count(*)) over ())::int as total
      from logistics.deliveries d
      where d.city_id = ${rider.city_id} and d.status = 'searching_for_driver'
      group by 1 order by 2 desc, 1 limit 8`,
    // Jobs that actually got a rider (so unpaid or abandoned requests don't count).
    sql<{ area: string; jobs: number }[]>`
      select ${area} as area, count(*)::int as jobs
      from logistics.deliveries d
      where d.city_id = ${rider.city_id} and d.assigned_driver_id is not null
        and d.created_at > now() - make_interval(days => ${BUSY_LOOKBACK_DAYS})
        and extract(hour from d.created_at at time zone 'Africa/Lagos')::int in (${rider.hour}, ${(rider.hour + 1) % 24})
      group by 1 order by 2 desc, 1 limit 6`,
  ]);
  return {
    cityName: rider.city,
    waitingNow: waiting.map((w) => ({ area: w.area, jobs: w.jobs })),
    waitingTotal: waiting[0]?.total ?? 0,
    hour: rider.hour,
    usuallyBusy: usual,
  };
}
