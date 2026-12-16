import "server-only";
import { randomUUID } from "node:crypto";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { type CurrencyCode, type Money, money, type MoneyDto, toDto } from "@/platform/money";
import { PLATFORM_BANK, postJournal, RIDER_PAY_EXPENSE, riderEarningsAccount } from "./ledger";

/**
 * Rider pay. A completed delivery credits the rider's "earnings owed"
 * account; a payout debits it. The balance of that account is what
 * Dehlivar owes the rider, always derived from the ledger.
 */

/** Called inside the delivery's own transaction when it is completed. */
export async function recordRiderEarning(tx: Tx, input: { deliveryId: string; driverId: string; pay: Money; occurredAt?: Date }): Promise<void> {
  if (input.pay.amountMinor <= 0n) return;
  await postJournal(tx, {
    kind: "rider_earning",
    referenceType: "delivery",
    referenceId: input.deliveryId,
    idempotencyKey: `rider_earning:${input.deliveryId}`,
    occurredAt: input.occurredAt,
    entries: [
      { account: RIDER_PAY_EXPENSE, amount: input.pay },
      { account: riderEarningsAccount(input.driverId), amount: money(-input.pay.amountMinor, input.pay.currency) },
    ],
  });
}

/**
 * Earnings from the last 24 hours are still settling. The journal is created
 * in the same transaction that marks the delivery complete, so its timestamp
 * is the authoritative start of the settlement period.
 */
export async function pendingRiderEarnings(
  sql: ReturnType<typeof db> | Tx,
  driverId: string,
  currency: string,
): Promise<bigint> {
  const [row] = await sql<{ amount: bigint }[]> `
    select coalesce(sum(-e.amount_minor), 0)::bigint as amount
    from finance.ledger_journals j
    join finance.ledger_entries e on e.journal_id = j.id
    join finance.ledger_accounts a on a.id = e.account_id
    where j.kind = 'rider_earning'
      and j.occurred_at > now() - interval '24 hours'
      and a.owner_type = 'driver'
      and a.owner_id = ${driverId}
      and a.purpose = 'earnings_payable'
      and a.currency = ${currency}
      and e.amount_minor < 0`;
  return row?.amount ?? 0n;
}

async function owedTo(sql: ReturnType<typeof db> | Tx, driverId: string, currency: string, lock = false): Promise<bigint> {
  const rows = lock
    ? await sql<{ balance: bigint }[]>`
        select b.balance_minor as balance from finance.account_balances b
        join finance.ledger_accounts a on a.id = b.account_id
        where a.owner_type = 'driver' and a.owner_id = ${driverId} and a.purpose = 'earnings_payable' and a.currency = ${currency}
        for update of b`
    : await sql<{ balance: bigint }[]>`
        select b.balance_minor as balance from finance.account_balances b
        join finance.ledger_accounts a on a.id = b.account_id
        where a.owner_type = 'driver' and a.owner_id = ${driverId} and a.purpose = 'earnings_payable' and a.currency = ${currency}`;
  // A liability's balance is negative (credits); what is owed is its opposite.
  return -(rows[0]?.balance ?? 0n);
}

async function riderCurrency(sql: ReturnType<typeof db> | Tx, driverId: string): Promise<CurrencyCode> {
  const [row] = await sql<{ currency: string }[]>`
    select co.currency_code as currency from fleet.drivers d
    join geo.cities c on c.id = d.home_city_id join geo.regions r on r.id = c.region_id join geo.countries co on co.code = r.country_code
    where d.id = ${driverId}`;
  if (!row) throw NotFoundError("rider");
  return row.currency as CurrencyCode;
}

export type RiderEarnings = {
  owed: MoneyDto;
  today: MoneyDto;
  thisWeek: MoneyDto;
  deliveredToday: number;
  deliveredThisWeek: number;
  completed: { reference: string; deliveredAt: Date; businessName: string; dropoffArea: string; pay: MoneyDto }[];
  payouts: { paidAt: Date; amount: MoneyDto; note: string | null }[];
};

export async function getRiderEarnings(actor: Actor): Promise<RiderEarnings> {
  authorize(actor, "driver.earnings.view");
  const driverId = actor.driverId;
  if (!driverId) throw ForbiddenError("rider.not_a_rider");
  const sql = db();
  const currency = await riderCurrency(sql, driverId);
  const [totals, completed, payouts, owed] = await Promise.all([
    sql<{ today: bigint; week: bigint; n_today: number; n_week: number }[]>`
      with bounds as (
        select date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos' as day_start,
               date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos' as week_start
      )
      select coalesce(sum(d.rider_pay_minor) filter (where d.delivered_at >= b.day_start), 0)::bigint as today,
             coalesce(sum(d.rider_pay_minor) filter (where d.delivered_at >= b.week_start), 0)::bigint as week,
             count(*) filter (where d.delivered_at >= b.day_start)::int as n_today,
             count(*) filter (where d.delivered_at >= b.week_start)::int as n_week
      from logistics.deliveries d, bounds b
      where d.assigned_driver_id = ${driverId} and d.status = 'delivered' and d.delivered_at >= b.week_start`,
    sql<{ reference: string; delivered_at: Date; business: string; area: string; pay: bigint; currency: string }[]>`
      select d.reference, d.delivered_at, o.display_name as business, coalesce(x.area, x.line1) as area,
             coalesce(d.rider_pay_minor, 0) as pay, d.currency
      from logistics.deliveries d
      join org.organizations o on o.id = d.organization_id
      join logistics.delivery_stops x on x.delivery_id = d.id and x.kind = 'dropoff'
      where d.assigned_driver_id = ${driverId} and d.status = 'delivered'
      order by d.delivered_at desc limit 50`,
    sql<{ completed_at: Date; amount: bigint; currency: string; note: string | null }[]>`
      select coalesce(completed_at, created_at) as completed_at, amount_minor as amount, currency, note
      from finance.payouts where driver_id = ${driverId} and status = 'paid'
      order by created_at desc limit 20`,
    owedTo(sql, driverId, currency),
  ]);
  const t = totals[0] ?? { today: 0n, week: 0n, n_today: 0, n_week: 0 };
  return {
    owed: toDto(money(owed, currency)),
    today: toDto(money(t.today, currency)),
    thisWeek: toDto(money(t.week, currency)),
    deliveredToday: t.n_today,
    deliveredThisWeek: t.n_week,
    completed: completed.map((c) => ({
      reference: c.reference,
      deliveredAt: c.delivered_at,
      businessName: c.business,
      dropoffArea: c.area,
      pay: toDto(money(c.pay, c.currency as CurrencyCode)),
    })),
    payouts: payouts.map((p) => ({ paidAt: p.completed_at, amount: toDto(money(p.amount, p.currency as CurrencyCode)), note: p.note })),
  };
}

// ------------------------------------------------------------------- admin

export type RiderBalance = {
  driverId: string;
  name: string;
  phone: string | null;
  city: string;
  owed: MoneyDto;
  deliveredThisWeek: number;
  lastPaidAt: Date | null;
  /** Their saved bank account ("GTBank ••••1234"), if they added one for withdrawals. */
  bankAccount: string | null;
  /** A withdrawal on its way to their bank. */
  withdrawing: MoneyDto | null;
};

export async function listRiderBalances(actor: Actor): Promise<RiderBalance[]> {
  const scope = platformCityScope(actor, "settlements.view");
  if (scope === "none") throw ForbiddenError("payouts.view_forbidden");
  const sql = db();
  const rows = await sql<{ driver_id: string; name: string; phone: string | null; city: string; currency: string; owed: bigint; week: number; last_paid: Date | null; bank: string | null; withdrawing: bigint | null }[]>`
    select d.id as driver_id, u.display_name as name, d.contact_phone_e164 as phone, c.name as city, co.currency_code as currency,
           coalesce((select -b.balance_minor from finance.account_balances b join finance.ledger_accounts a on a.id = b.account_id
                     where a.owner_type = 'driver' and a.owner_id = d.id and a.purpose = 'earnings_payable' and a.currency = co.currency_code), 0)::bigint as owed,
           (select count(*)::int from logistics.deliveries x where x.assigned_driver_id = d.id and x.status = 'delivered'
              and x.delivered_at >= date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos') as week,
           (select max(p.completed_at) from finance.payouts p where p.driver_id = d.id and p.status = 'paid') as last_paid,
           (select a.bank_name || ' ••••' || a.account_last4 from finance.payout_accounts a where a.driver_id = d.id and a.is_default) as bank,
           (select sum(p.amount_minor)::bigint from finance.payouts p where p.driver_id = d.id and p.status in ('pending', 'processing')) as withdrawing
    from fleet.drivers d
    join identity.users u on u.id = d.user_id
    join geo.cities c on c.id = d.home_city_id join geo.regions r on r.id = c.region_id join geo.countries co on co.code = r.country_code
    where d.status in ('active', 'suspended', 'offboarded')
      and (${scope === "all"} or d.home_city_id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[]))
    order by owed desc, u.display_name`;
  return rows
    .filter((r) => r.owed !== 0n || r.week > 0 || r.withdrawing)
    .map((r) => ({
      driverId: r.driver_id,
      name: r.name,
      phone: r.phone,
      city: r.city,
      owed: toDto(money(r.owed, r.currency as CurrencyCode)),
      deliveredThisWeek: r.week,
      lastPaidAt: r.last_paid,
      bankAccount: r.bank,
      withdrawing: r.withdrawing ? toDto(money(r.withdrawing, r.currency as CurrencyCode)) : null,
    }));
}

/**
 * Record money Dehlivar paid a rider outside the app (bank transfer during
 * the pilot). Needs payout approval rights and a fresh second factor.
 */
export async function recordManualRiderPayout(actor: Actor, driverId: string, amountMinor: bigint, note: string, requestId: string): Promise<void> {
  const [city] = await db()<{ city_id: string }[]>`select home_city_id as city_id from fleet.drivers where id = ${driverId}`;
  if (!city) throw NotFoundError("rider");
  authorize(actor, "settlements.approve", { cityId: city.city_id });
  const memo = note.trim();
  if (memo.length < 3 || memo.length > 300) {
    throw ValidationError("payout.note_required", "Add a short note, for example the bank transfer reference.", [{ field: "note", issue: "Required." }]);
  }
  if (amountMinor <= 0n) throw ValidationError("payout.amount_invalid", "Enter an amount above zero.", [{ field: "amount", issue: "Too small." }]);

  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const currency = await riderCurrency(tx, driverId);
    // Lock the rider's balance so two admins can't pay the same money twice.
    const owed = await owedTo(tx, driverId, currency, true);
    const pending = await pendingRiderEarnings(tx, driverId, currency);
    const withdrawable = owed - pending;
    if (amountMinor > withdrawable) {
      throw ConflictError("payout.more_than_owed", "That amount exceeds this rider's withdrawable balance. Earnings must settle for 24 hours before payout.");
    }
    const amount = money(amountMinor, currency);
    const [payout] = await tx<{ id: string }[]>`
      insert into finance.payouts (recipient_type, driver_id, currency, amount_minor, provider, idempotency_key, status, completed_at, note, recorded_by)
      values ('driver', ${driverId}, ${currency}, ${amountMinor}, 'manual', ${`manual:${randomUUID()}`}, 'paid', now(), ${memo}, ${actor.userId})
      returning id`;
    await postJournal(tx, {
      kind: "rider_payout",
      referenceType: "payout",
      referenceId: payout!.id,
      idempotencyKey: `rider_payout:${payout!.id}`,
      memo,
      createdBy: actor.userId,
      entries: [
        { account: riderEarningsAccount(driverId), amount },
        { account: PLATFORM_BANK, amount: money(-amountMinor, currency) },
      ],
    });
    await recordAudit(tx, { actorId: actor.userId, organizationId: null, action: "payout.rider_recorded", resourceType: "payout", resourceId: payout!.id, reason: memo, after: { driverId, amountMinor: amountMinor.toString(), currency } });
    await emitEvent(tx, { type: "payout.paid", aggregateType: "payout", aggregateId: payout!.id, organizationId: null, payload: { driverId } });
  });
}
