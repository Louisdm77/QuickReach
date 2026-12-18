import "server-only";
import { randomUUID } from "node:crypto";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";
import { shopCommissionBps } from "./fees";
import { businessSalesAccount } from "./intents";
import { PLATFORM_BANK, postJournal } from "./ledger";

/**
 * Money owed to businesses for items customers bought through Dehlivar.
 * An order's item money, less Dehlivar's commission, becomes the business's
 * when the order is delivered; payouts take it out again.
 */
/** What the shop receives for an order's items: the item money less the commission written into the order's quote (half up, as in the ledger). */
const SHOP_RECEIVES = (sql: ReturnType<typeof db>) =>
  sql`(o.subtotal_minor - o.discount_minor) - (((o.subtotal_minor - o.discount_minor) * coalesce((q.breakdown ->> 'commissionBps')::int, 0) + 5000) / 10000)`;

async function currencyOf(sql: ReturnType<typeof db> | Tx, organizationId: string): Promise<CurrencyCode> {
  const [row] = await sql<{ currency: string }[]>`
    select co.currency_code as currency from org.organizations o join geo.countries co on co.code = o.country_code where o.id = ${organizationId}`;
  if (!row) throw NotFoundError("organization");
  return row.currency as CurrencyCode;
}

async function owedToBusiness(sql: ReturnType<typeof db> | Tx, organizationId: string, currency: string, branchIds: readonly string[] | null, lock = false): Promise<bigint> {
  const rows = lock
    ? await sql<{ balance: bigint }[]> `
        select b.balance_minor as balance
        from finance.account_balances b
        join finance.ledger_accounts a on a.id = b.account_id
        left join org.vendor_branches vb on a.owner_type = 'branch' and a.owner_id = vb.id
        where a.purpose = 'sales_payable' and a.currency = ${currency}
          and ((a.owner_type = 'organization' and a.owner_id = ${organizationId} and ${branchIds === null})
            or (a.owner_type = 'branch' and vb.organization_id = ${organizationId} and (${branchIds === null} or a.owner_id = any(${sql.array(branchIds ? [...branchIds] : [])}::uuid[]))))
        for update of b`
    : await sql<{ balance: bigint }[]> `
        select b.balance_minor as balance
        from finance.account_balances b
        join finance.ledger_accounts a on a.id = b.account_id
        left join org.vendor_branches vb on a.owner_type = 'branch' and a.owner_id = vb.id
        where a.purpose = 'sales_payable' and a.currency = ${currency}
          and ((a.owner_type = 'organization' and a.owner_id = ${organizationId} and ${branchIds === null})
            or (a.owner_type = 'branch' and vb.organization_id = ${organizationId} and (${branchIds === null} or a.owner_id = any(${sql.array(branchIds ? [...branchIds] : [])}::uuid[]))))`;
  return rows.reduce((total, row) => total - row.balance, 0n);
}

async function owedToLegacyBusiness(sql: ReturnType<typeof db> | Tx, organizationId: string, currency: string, lock = false): Promise<bigint> {
  const rows = lock
    ? await sql<{ balance: bigint }[]>`
        select b.balance_minor as balance from finance.account_balances b
        join finance.ledger_accounts a on a.id = b.account_id
        where a.owner_type = 'organization' and a.owner_id = ${organizationId}
          and a.purpose = 'sales_payable' and a.currency = ${currency}
        for update of b`
    : await sql<{ balance: bigint }[]>`
        select b.balance_minor as balance from finance.account_balances b
        join finance.ledger_accounts a on a.id = b.account_id
        where a.owner_type = 'organization' and a.owner_id = ${organizationId}
          and a.purpose = 'sales_payable' and a.currency = ${currency}`;
  return rows.reduce((total, row) => total - row.balance, 0n);
}

export type BusinessEarnings = {
  /** Dehlivar's commission on new orders, as a percentage (0 when none). Amounts below are already after commission. */
  commissionPercent: number;
  owed: MoneyDto;
  onTheWay: MoneyDto;
  salesThisWeek: MoneyDto;
  branchBalances: { branchId: string; branchName: string; owed: MoneyDto }[];
  sales: { reference: string; at: Date; items: MoneyDto; status: string }[];
  payouts: { at: Date; amount: MoneyDto; note: string | null }[];
};

export async function getBusinessEarnings(actor: Actor, organizationId: string): Promise<BusinessEarnings> {
  const membership = actor.memberships.find((m) => m.organizationId === organizationId);
  const branchIds = membership?.branchIds ?? null;
  authorize(actor, "payments.view", { organizationId, branchId: branchIds ? branchIds[0] ?? null : null });
  const sql = db();
  const currency = await currencyOf(sql, organizationId);
  const [owed, commissionBps, pending, week, branchBalances, sales, payouts] = await Promise.all([
    owedToBusiness(sql, organizationId, currency, branchIds),
    shopCommissionBps(sql, organizationId),
    sql<{ total: bigint }[]> `
      select coalesce(sum(${SHOP_RECEIVES(sql)}), 0)::bigint as total from commerce.orders o
      left join pricing.price_quotes q on q.id = o.price_quote_id
      where o.organization_id = ${organizationId} and o.status in ('confirmed', 'preparing', 'ready')
        and (${branchIds === null} or o.branch_id = any(${sql.array(branchIds ? [...branchIds] : [])}::uuid[]))`,
    sql<{ total: bigint }[]> `
      select coalesce(sum(${SHOP_RECEIVES(sql)}), 0)::bigint as total from commerce.orders o
      left join pricing.price_quotes q on q.id = o.price_quote_id
      where o.organization_id = ${organizationId} and o.status = 'fulfilled'
        and o.status_changed_at >= date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'
        and (${branchIds === null} or o.branch_id = any(${sql.array(branchIds ? [...branchIds] : [])}::uuid[]))`,
    sql<{ branchId: string; branchName: string; owed: bigint }[]> `
      select b.id as "branchId", b.name as "branchName", coalesce(-bal.balance_minor, 0)::bigint as owed
      from org.vendor_branches b
      left join finance.ledger_accounts a on a.owner_type = 'branch' and a.owner_id = b.id and a.purpose = 'sales_payable' and a.currency = ${currency}
      left join finance.account_balances bal on bal.account_id = a.id
      where b.organization_id = ${organizationId}
        and (${branchIds === null} or b.id = any(${sql.array(branchIds ? [...branchIds] : [])}::uuid[]))
      order by b.name`,
    sql<{ reference: string; at: Date; items: bigint; status: string }[]> `
      select o.reference, o.placed_at as at, (${SHOP_RECEIVES(sql)})::bigint as items, o.status from commerce.orders o
      left join pricing.price_quotes q on q.id = o.price_quote_id
      where o.organization_id = ${organizationId} and o.channel = 'marketplace'
        and (${branchIds === null} or o.branch_id = any(${sql.array(branchIds ? [...branchIds] : [])}::uuid[]))
        and exists (select 1 from finance.payment_intents i where i.order_id = o.id and i.status in ('successful', 'refunded', 'partially_refunded'))
      order by o.placed_at desc limit 50`,
    sql<{ at: Date; amount: bigint; note: string | null }[]> `
      select coalesce(completed_at, created_at) as at, amount_minor as amount, note from finance.payouts
      where organization_id = ${organizationId} and status = 'paid'
        and (${branchIds === null} or branch_id = any(${sql.array(branchIds ? [...branchIds] : [])}::uuid[]))
      order by created_at desc limit 20`
  ]);
  const m = (v: bigint) => toDto(money(v, currency));
  return {
    commissionPercent: commissionBps / 100,
    owed: m(owed),
    onTheWay: m(pending[0]?.total ?? 0n),
    salesThisWeek: m(week[0]?.total ?? 0n),
    branchBalances: branchBalances.map((b) => ({ branchId: b.branchId, branchName: b.branchName, owed: m(b.owed) })),
    sales: sales.map((s) => ({ reference: s.reference, at: s.at, items: m(s.items), status: s.status })),
    payouts: payouts.map((p) => ({ at: p.at, amount: m(p.amount), note: p.note })),
  };
}
export type BusinessBalance = {
  organizationId: string;
  name: string;
  phone: string | null;
  city: string;
  /** Legacy business-wide balance only; operations can record a manual transfer against this amount. */
  owed: MoneyDto;
  /** Earnings held for individual branches; branch managers withdraw these themselves. */
  branchOwed: MoneyDto;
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
  const rows = await sql<{ id: string; name: string; phone: string | null; city: string; currency: string; owed: bigint; branch_owed: bigint; week: number; last_paid: Date | null; bank: string | null; withdrawing: bigint | null }[]>`
    select o.id, o.display_name as name, o.contact_phone_e164 as phone, c.name as city, co.currency_code as currency,
           coalesce((select -sum(bal.balance_minor) from finance.account_balances bal
                     join finance.ledger_accounts a on a.id = bal.account_id
                     where a.owner_type = 'organization' and a.owner_id = o.id
                       and a.purpose = 'sales_payable' and a.currency = co.currency_code), 0)::bigint as owed,
           coalesce((select -sum(bal.balance_minor) from finance.account_balances bal
                     join finance.ledger_accounts a on a.id = bal.account_id
                     join org.vendor_branches vb on vb.id = a.owner_id
                     where a.owner_type = 'branch' and vb.organization_id = o.id
                       and a.purpose = 'sales_payable' and a.currency = co.currency_code
                       and (${scope === "all"} or vb.city_id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[]))), 0)::bigint as branch_owed,
           (select count(*)::int from commerce.orders x join org.vendor_branches xb on xb.id = x.branch_id where x.organization_id = o.id and x.status = 'fulfilled'
              and x.status_changed_at >= date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'
              and (${scope === "all"} or xb.city_id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[]))) as week,
           (select max(p.completed_at) from finance.payouts p where p.organization_id = o.id and p.status = 'paid'
              and (${scope === "all"} or p.branch_id is null or exists (select 1 from org.vendor_branches pb where pb.id = p.branch_id and pb.city_id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[])))) as last_paid,
           (select a.bank_name || ' ••••' || a.account_last4 from finance.payout_accounts a where a.organization_id = o.id and a.owner_type = 'organization' and a.is_default) as bank,
           (select sum(p.amount_minor)::bigint from finance.payouts p where p.organization_id = o.id and p.status in ('pending', 'processing')) as withdrawing
    from org.organizations o
    join geo.countries co on co.code = o.country_code
    join lateral (select b.city_id from org.vendor_branches b where b.organization_id = o.id
      and (${scope === "all"} or b.city_id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[])) order by b.created_at limit 1) b on true
    join geo.cities c on c.id = b.city_id
    where (${scope === "all"} or b.city_id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[]))
      and exists (select 1 from finance.ledger_accounts a left join org.vendor_branches vb on a.owner_type = 'branch' and a.owner_id = vb.id where a.purpose = 'sales_payable' and ((a.owner_type = 'organization' and a.owner_id = o.id) or (a.owner_type = 'branch' and vb.organization_id = o.id)))
    order by branch_owed desc, owed desc, o.display_name`;
  return rows.map((r) => ({
    organizationId: r.id,
    name: r.name,
    phone: r.phone,
    city: r.city,
    owed: toDto(money(r.owed, r.currency as CurrencyCode)),
    branchOwed: toDto(money(r.branch_owed, r.currency as CurrencyCode)),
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
    const owed = await owedToLegacyBusiness(tx, organizationId, currency, true);
    if (amountMinor > owed) throw ConflictError("payout.more_than_owed", "That is more than Dehlivar owes this business. Refresh the page and check the amount.");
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
