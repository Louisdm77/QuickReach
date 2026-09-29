import "server-only";
import { randomUUID } from "node:crypto";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";
import { businessSalesAccount } from "./intents";
import { PLATFORM_BANK, postJournal } from "./ledger";

/**
 * Money owed to businesses for items customers bought through QuickReach.
 * An order's item money becomes the business's when the order is delivered;
 * payouts (bank transfers during the pilot) take it out again.
 */
async function currencyOf(sql: ReturnType<typeof db> | Tx, organizationId: string): Promise<CurrencyCode> {
  const [row] = await sql<{ currency: string }[]>`
    select co.currency_code as currency from org.organizations o join geo.countries co on co.code = o.country_code where o.id = ${organizationId}`;
  if (!row) throw NotFoundError("organization");
  return row.currency as CurrencyCode;
}

async function owedToBusiness(sql: ReturnType<typeof db> | Tx, organizationId: string, currency: string, lock = false): Promise<bigint> {
  const rows = lock
    ? await sql<{ balance: bigint }[]>`
        select b.balance_minor as balance from finance.account_balances b join finance.ledger_accounts a on a.id = b.account_id
        where a.owner_type = 'organization' and a.owner_id = ${organizationId} and a.purpose = 'sales_payable' and a.currency = ${currency}
        for update of b`
    : await sql<{ balance: bigint }[]>`
        select b.balance_minor as balance from finance.account_balances b join finance.ledger_accounts a on a.id = b.account_id
        where a.owner_type = 'organization' and a.owner_id = ${organizationId} and a.purpose = 'sales_payable' and a.currency = ${currency}`;
  return -(rows[0]?.balance ?? 0n);
}

export type BusinessEarnings = {
  owed: MoneyDto;
  onTheWay: MoneyDto;
  salesThisWeek: MoneyDto;
  sales: { reference: string; at: Date; items: MoneyDto; status: string }[];
  payouts: { at: Date; amount: MoneyDto; note: string | null }[];
};

export async function getBusinessEarnings(actor: Actor, organizationId: string): Promise<BusinessEarnings> {
  authorize(actor, "payments.view", { organizationId });
  const sql = db();
  const currency = await currencyOf(sql, organizationId);
  const [owed, pending, week, sales, payouts] = await Promise.all([
    owedToBusiness(sql, organizationId, currency),
    sql<{ total: bigint }[]>`
      select coalesce(sum(o.subtotal_minor - o.discount_minor), 0)::bigint as total from commerce.orders o
      where o.organization_id = ${organizationId} and o.status in ('confirmed', 'preparing', 'ready')`,
    sql<{ total: bigint }[]>`
      select coalesce(sum(o.subtotal_minor - o.discount_minor), 0)::bigint as total from commerce.orders o
      where o.organization_id = ${organizationId} and o.status = 'fulfilled'
        and o.status_changed_at >= date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'`,
    sql<{ reference: string; at: Date; items: bigint; status: string }[]>`
      select o.reference, o.placed_at as at, o.subtotal_minor - o.discount_minor as items, o.status from commerce.orders o
      where o.organization_id = ${organizationId} and o.channel = 'marketplace'
        and exists (select 1 from finance.payment_intents i where i.order_id = o.id and i.status in ('successful', 'refunded', 'partially_refunded'))
      order by o.placed_at desc limit 50`,
    sql<{ at: Date; amount: bigint; note: string | null }[]>`
      select coalesce(completed_at, created_at) as at, amount_minor as amount, note from finance.payouts
      where organization_id = ${organizationId} and status = 'paid' order by created_at desc limit 20`,
  ]);
  const m = (v: bigint) => toDto(money(v, currency));
  return {
    owed: m(owed),
    onTheWay: m(pending[0]?.total ?? 0n),
    salesThisWeek: m(week[0]?.total ?? 0n),
    sales: sales.map((s) => ({ reference: s.reference, at: s.at, items: m(s.items), status: s.status })),
    payouts: payouts.map((p) => ({ at: p.at, amount: m(p.amount), note: p.note })),
  };
}

export type BusinessBalance = {
  organizationId: string;
  name: string;
  phone: string | null;
  city: string;
  owed: MoneyDto;
  ordersThisWeek: number;
  lastPaidAt: Date | null;
  /** Their saved bank account, if they added one for withdrawals. */
  bankAccount: string | null;
  /** A withdrawal on its way to their bank. */
  withdrawing: MoneyDto | null;
};

export async function listBusinessBalances(actor: Actor): Promise<BusinessBalance[]> {
  const scope = platformCityScope(actor, "settlements.view");
  if (scope === "none") throw ForbiddenError("payouts.view_forbidden");
  const sql = db();
  const rows = await sql<{ id: string; name: string; phone: string | null; city: string; currency: string; owed: bigint; week: number; last_paid: Date | null; bank: string | null; withdrawing: bigint | null }[]>`
    select o.id, o.display_name as name, o.contact_phone_e164 as phone, c.name as city, co.currency_code as currency,
           coalesce((select -b.balance_minor from finance.account_balances b join finance.ledger_accounts a on a.id = b.account_id
                     where a.owner_type = 'organization' and a.owner_id = o.id and a.purpose = 'sales_payable' and a.currency = co.currency_code), 0)::bigint as owed,
           (select count(*)::int from commerce.orders x where x.organization_id = o.id and x.status = 'fulfilled'
              and x.status_changed_at >= date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos') as week,
           (select max(p.completed_at) from finance.payouts p where p.organization_id = o.id and p.status = 'paid') as last_paid,
           (select a.bank_name || ' ••••' || a.account_last4 from finance.payout_accounts a where a.organization_id = o.id and a.is_default) as bank,
           (select sum(p.amount_minor)::bigint from finance.payouts p where p.organization_id = o.id and p.status in ('pending', 'processing')) as withdrawing
    from org.organizations o
    join geo.countries co on co.code = o.country_code
    join lateral (select b.city_id from org.vendor_branches b where b.organization_id = o.id order by b.created_at limit 1) b on true
    join geo.cities c on c.id = b.city_id
    where (${scope === "all"} or b.city_id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[]))
      and exists (select 1 from finance.ledger_accounts a where a.owner_type = 'organization' and a.owner_id = o.id and a.purpose = 'sales_payable')
    order by owed desc, o.display_name`;
  return rows.map((r) => ({
    organizationId: r.id,
    name: r.name,
    phone: r.phone,
    city: r.city,
    owed: toDto(money(r.owed, r.currency as CurrencyCode)),
    ordersThisWeek: r.week,
    lastPaidAt: r.last_paid,
    bankAccount: r.bank,
    withdrawing: r.withdrawing ? toDto(money(r.withdrawing, r.currency as CurrencyCode)) : null,
  }));
}

export async function recordManualBusinessPayout(actor: Actor, organizationId: string, amountMinor: bigint, note: string, requestId: string): Promise<void> {
  const [city] = await db()<{ city_id: string }[]>`select city_id from org.vendor_branches where organization_id = ${organizationId} order by created_at limit 1`;
  if (!city) throw NotFoundError("organization");
  authorize(actor, "settlements.approve", { cityId: city.city_id });
  const memo = note.trim();
  if (memo.length < 3 || memo.length > 300) throw ValidationError("payout.note_required", "Add a short note, for example the bank transfer reference.", [{ field: "note", issue: "Required." }]);
  if (amountMinor <= 0n) throw ValidationError("payout.amount_invalid", "Enter an amount above zero.", [{ field: "amount", issue: "Too small." }]);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const currency = await currencyOf(tx, organizationId);
    const owed = await owedToBusiness(tx, organizationId, currency, true);
    if (amountMinor > owed) throw ConflictError("payout.more_than_owed", "That is more than QuickReach owes this business. Refresh the page and check the amount.");
    const [payout] = await tx<{ id: string }[]>`
      insert into finance.payouts (recipient_type, organization_id, currency, amount_minor, provider, idempotency_key, status, completed_at, note, recorded_by)
      values ('organization', ${organizationId}, ${currency}, ${amountMinor}, 'manual', ${`manual:${randomUUID()}`}, 'paid', now(), ${memo}, ${actor.userId})
      returning id`;
    await postJournal(tx, {
      kind: "business_payout",
      referenceType: "payout",
      referenceId: payout!.id,
      idempotencyKey: `business_payout:${payout!.id}`,
      memo,
      createdBy: actor.userId,
      entries: [
        { account: businessSalesAccount(organizationId), amount: money(amountMinor, currency) },
        { account: PLATFORM_BANK, amount: money(-amountMinor, currency) },
      ],
    });
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "payout.business_recorded", resourceType: "payout", resourceId: payout!.id, reason: memo, after: { amountMinor: amountMinor.toString(), currency } });
    await emitEvent(tx, { type: "payout.paid", aggregateType: "payout", aggregateId: payout!.id, organizationId });
  });
}
