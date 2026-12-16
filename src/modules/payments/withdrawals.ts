import "server-only";
import { randomUUID } from "node:crypto";
import { type Actor, authorize } from "@/modules/access";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { logger } from "@/platform/logging";
import { type CurrencyCode, format, money, type MoneyDto, toDto } from "@/platform/money";
import { createTransferRecipient, initiateTransfer, listBanks, PaystackError, paystackConfigured, resolveAccount } from "@/platform/paystack";
import { branchSalesAccount, businessSalesAccount } from "./intents";
import { assertWithdrawalPinUnchanged, verifyWithdrawalPinForAction } from "./withdrawal-pin";
import { pendingRiderEarnings } from "./rider-pay";
import { PAYSTACK_CLEARING, type AccountKey, postJournal, riderEarningsAccount } from "./ledger";

/**
 * Riders and businesses taking their money out: they save a bank account
 * (the bank tells us the name on it), then withdraw what Dehlivar owes them.
 * A withdrawal is a Paystack transfer from Dehlivar's Paystack balance.
 *
 * The amount leaves their balance when the withdrawal starts (so it can't be
 * withdrawn twice); if Paystack reports the transfer failed or was reversed,
 * it goes back.
 */
const log = logger.child({ module: "payments" });

/** Smallest withdrawal, in kobo (₦1,000). */
export const MIN_WITHDRAWAL_MINOR = 100_000n;

export type PayoutOwner = { kind: "driver"; driverId: string } | { kind: "organization"; organizationId: string } | { kind: "branch"; organizationId: string; branchId: string };

type OwnerRow = { account: AccountKey; currency: CurrencyCode; label: string };

async function ownerInfo(sql: ReturnType<typeof db> | Tx, owner: PayoutOwner): Promise<OwnerRow> {
  if (owner.kind === "driver") {
    const [row] = await sql<{ currency: string; name: string }[]> `
      select co.currency_code as currency, u.display_name as name from fleet.drivers d
      join identity.users u on u.id = d.user_id
      join geo.cities c on c.id = d.home_city_id join geo.regions r on r.id = c.region_id join geo.countries co on co.code = r.country_code
      where d.id = ${owner.driverId}`;
    if (!row) throw NotFoundError("rider");
    return { account: riderEarningsAccount(owner.driverId), currency: row.currency as CurrencyCode, label: row.name };
  }
  if (owner.kind === "branch") {
    const [row] = await sql<{ currency: string; name: string }[]> `
      select co.currency_code as currency, b.name as name
      from org.vendor_branches b
      join org.organizations o on o.id = b.organization_id
      join geo.countries co on co.code = o.country_code
      where b.id = ${owner.branchId} and b.organization_id = ${owner.organizationId}`;
    if (!row) throw NotFoundError("branch");
    return { account: branchSalesAccount(owner.branchId), currency: row.currency as CurrencyCode, label: row.name };
  }
  const [row] = await sql<{ currency: string; name: string }[]> `
    select co.currency_code as currency, o.display_name as name from org.organizations o join geo.countries co on co.code = o.country_code
    where o.id = ${owner.organizationId}`;
  if (!row) throw NotFoundError("organization");
  return { account: businessSalesAccount(owner.organizationId), currency: row.currency as CurrencyCode, label: row.name };
}
/** Only the rider themselves, or the business's owner, can manage its payouts. */
function authorizeOwner(actor: Actor, owner: PayoutOwner, permission: "payments.view" | "payout_accounts.manage" | "settlements.withdraw" = "payments.view"): void {
  if (owner.kind === "driver") {
    authorize(actor, "driver.earnings.view");
    if (actor.driverId !== owner.driverId) throw ForbiddenError("payout.not_yours");
    return;
  }
  if (owner.kind === "organization") {
    authorize(actor, "org.update", { organizationId: owner.organizationId });
    return;
  }
  authorize(actor, permission, { organizationId: owner.organizationId, branchId: owner.branchId });
}

/** Filter payout records by their exact owner. */
const ownedBy = (sql: ReturnType<typeof db> | Tx, owner: PayoutOwner) =>
  owner.kind === "driver" ? sql`driver_id = ${owner.driverId}`
    : owner.kind === "organization" ? sql`organization_id = ${owner.organizationId} and branch_id is null`
      : sql`branch_id = ${owner.branchId} and organization_id = ${owner.organizationId}`;

/** Withdrawable earnings owed to this rider or business (optionally locking the balance). */
async function balanceOf(sql: ReturnType<typeof db> | Tx, info: OwnerRow, lock: boolean): Promise<bigint> {
  const a = info.account;
  const rows = lock
    ? await sql<{ balance: bigint }[]>`
        select b.balance_minor as balance from finance.account_balances b join finance.ledger_accounts l on l.id = b.account_id
        where l.owner_type = ${a.ownerType} and l.owner_id = ${a.ownerId} and l.purpose = ${a.purpose} and l.currency = ${info.currency}
        for update of b`
    : await sql<{ balance: bigint }[]>`
        select b.balance_minor as balance from finance.account_balances b join finance.ledger_accounts l on l.id = b.account_id
        where l.owner_type = ${a.ownerType} and l.owner_id = ${a.ownerId} and l.purpose = ${a.purpose} and l.currency = ${info.currency}`;
  const owed = -(rows[0]?.balance ?? 0n); // a liability: what is owed is the opposite of its balance
  const available = owed - await settling(sql, info);
  return available > 0n ? available : 0n;
}

/**
 * Earnings still inside their 24-hour settlement period, which can't be
 * withdrawn yet: a rider's delivery pay, and a business's or branch's
 * order sales (from when the order was delivered).
 */
async function settling(sql: ReturnType<typeof db> | Tx, info: OwnerRow): Promise<bigint> {
  const a = info.account;
  if (!a.ownerId) return 0n;
  if (a.ownerType === "driver" && a.purpose === "earnings_payable") return pendingRiderEarnings(sql, a.ownerId, info.currency);
  if ((a.ownerType === "organization" || a.ownerType === "branch") && a.purpose === "sales_payable") {
    const [row] = await sql<{ amount: bigint }[]>`
      select coalesce(sum(-e.amount_minor), 0)::bigint as amount
      from finance.ledger_journals j
      join finance.ledger_entries e on e.journal_id = j.id
      join finance.ledger_accounts l on l.id = e.account_id
      where j.kind = 'order_fulfilled'
        and j.occurred_at > now() - interval '24 hours'
        and l.owner_type = ${a.ownerType}
        and l.owner_id = ${a.ownerId}
        and l.purpose = 'sales_payable'
        and l.currency = ${info.currency}
        and e.amount_minor < 0`;
    return row?.amount ?? 0n;
  }
  return 0n;
}

// ---------------------------------------------------------------- banks

export async function bankList(): Promise<{ name: string; code: string }[]> {
  if (!paystackConfigured()) return [];
  try {
    return await listBanks();
  } catch (error) {
    log.warn({ err: error }, "could not load the bank list");
    return [];
  }
}

export type PayoutAccountView = { bankName: string; last4: string; accountName: string };

export async function getPayoutAccount(actor: Actor, owner: PayoutOwner): Promise<PayoutAccountView | null> {
  authorizeOwner(actor, owner, "payments.view");
  const sql = db();
  const [row] = await sql<{ bank_name: string; last4: string; account_name: string }[]>`
    select bank_name, account_last4 as last4, account_name from finance.payout_accounts
    where ${ownedBy(sql, owner)} and is_default and provider = 'paystack'`;
  return row ? { bankName: row.bank_name, last4: row.last4, accountName: row.account_name } : null;
}

/**
 * Saves the bank account money is sent to. The bank confirms the account and
 * gives us the name on it; only the last 4 digits are kept.
 */
export async function savePayoutAccount(actor: Actor, owner: PayoutOwner, input: { bankCode: string; accountNumber: string }, requestId: string): Promise<PayoutAccountView> {
  authorizeOwner(actor, owner, "payout_accounts.manage");
  if (!paystackConfigured()) throw new AppError("conflict", "payout.not_enabled", "Bank payouts aren't switched on yet.");
  const accountNumber = input.accountNumber.replace(/\s+/g, "");
  if (!/^\d{10}$/.test(accountNumber)) throw ValidationError("payout.account_number", "Enter your 10-digit account number.", [{ field: "accountNumber", issue: "10 digits." }]);
  const banks = await listBanks();
  const bank = banks.find((b) => b.code === input.bankCode);
  if (!bank) throw ValidationError("payout.bank", "Choose your bank.", [{ field: "bankCode", issue: "Choose your bank." }]);
  const info = await ownerInfo(db(), owner);

  let accountName: string;
  try {
    ({ accountName } = await resolveAccount(accountNumber, bank.code));
  } catch (error) {
    // Keep Paystack's own reason in the logs (never the full account number).
    const status = error instanceof PaystackError ? error.status : 0;
    log.warn({ err: error, status, bankCode: bank.code, last4: accountNumber.slice(-4) }, "bank account lookup failed");
    // Only a clear "no such account" answer means the details are wrong.
    // Rate limits, Paystack errors and timeouts are not the customer's fault.
    if (status === 400 || status === 404 || status === 422) {
      throw ValidationError("payout.account_not_found", "The bank couldn't find that account. Check the number and the bank.", [{ field: "accountNumber", issue: "Not found at this bank." }]);
    }
    throw new AppError("payment_provider", "payout.lookup_unavailable", "We couldn't check this account with the bank just now. Your details may be correct. Please try again in a few minutes.");
  }
  const recipient = await createTransferRecipient({ name: accountName, accountNumber, bankCode: bank.code, currency: info.currency });

  await withTransaction({ actorId: actor.userId, actorType: owner.kind === "driver" ? "driver" : "user", requestId }, async (tx) => {
    await tx`update finance.payout_accounts set is_default = false where ${ownedBy(tx, owner)} and is_default`;
    // Paystack gives the same recipient code for the same bank account, and
    // other owners (a branch and its business, say) may share that account.
    // Only ever reuse this owner's own record; never touch anyone else's.
    const [mine] = await tx<{ id: string }[]>`
      select id from finance.payout_accounts
      where ${ownedBy(tx, owner)} and provider = 'paystack' and provider_recipient_code = ${recipient.recipientCode}
      for update`;
    let saved: { id: string } | undefined;
    if (mine) {
      [saved] = await tx<{ id: string }[]>`
        update finance.payout_accounts
        set is_default = true, verified_at = now(), bank_name = ${recipient.bankName || bank.name}, bank_code = ${bank.code},
            account_last4 = ${accountNumber.slice(-4)}, account_name = ${accountName}
        where id = ${mine.id}
        returning id`;
    } else {
      try {
        [saved] = await tx<{ id: string }[]>`
          insert into finance.payout_accounts (owner_type, organization_id, driver_id, branch_id, provider, provider_recipient_code, bank_name, bank_code, account_last4, account_name, verified_at, is_default)
          values (${owner.kind}, ${owner.kind === "organization" || owner.kind === "branch" ? owner.organizationId : null}, ${owner.kind === "driver" ? owner.driverId : null}, ${owner.kind === "branch" ? owner.branchId : null}, 'paystack',
                  ${recipient.recipientCode}, ${recipient.bankName || bank.name}, ${bank.code}, ${accountNumber.slice(-4)}, ${accountName}, now(), true)
          returning id`;
      } catch (error) {
        // A database without migration 20261215210019 still has the old
        // uniqueness rules (one owner per bank account; branches counted as the
        // business). Say so plainly instead of failing with a generic error.
        if ((error as { code?: string }).code === "23505") {
          throw ConflictError("payout.account_conflict", "We couldn't save this bank account just now. Please try again in a few minutes.");
        }
        throw error;
      }
    }
    await recordAudit(tx, {
      actorId: actor.userId,
      organizationId: owner.kind === "organization" || owner.kind === "branch" ? owner.organizationId : null,
      action: "payout_account.saved",
      resourceType: "payout_account",
      resourceId: saved!.id,
      after: { bank: bank.name, last4: accountNumber.slice(-4) },
    });
  });
  return { bankName: recipient.bankName || bank.name, last4: accountNumber.slice(-4), accountName };
}

// ---------------------------------------------------------- withdrawals

export type WithdrawalView = {
  id: string;
  at: Date;
  amount: MoneyDto;
  status: "processing" | "paid" | "failed" | "reversed";
  to: string | null;
  note: string | null;
  /** The branch it was withdrawn for, on the business-wide history only. */
  branchName: string | null;
};

/**
 * Withdrawal history. A branch sees only its own; the business-wide view
 * (owner) lists every withdrawal of the business, each marked with its branch.
 */
export async function listWithdrawals(actor: Actor, owner: PayoutOwner, limit = 20): Promise<WithdrawalView[]> {
  authorizeOwner(actor, owner, "payments.view");
  const sql = db();
  const rows = await sql<{ id: string; at: Date; amount: bigint; currency: string; status: string; bank: string | null; last4: string | null; note: string | null; provider: string; branch_name: string | null }[]>`
    select p.id, coalesce(p.completed_at, p.created_at) as at, p.amount_minor as amount, p.currency, p.status, a.bank_name as bank, a.account_last4 as last4, p.note, p.provider,
           b.name as branch_name
    from finance.payouts p
    left join finance.payout_accounts a on a.id = p.payout_account_id
    left join org.vendor_branches b on b.id = p.branch_id
    where ${owner.kind === "driver" ? sql`p.driver_id = ${owner.driverId}`
      : owner.kind === "branch" ? sql`p.branch_id = ${owner.branchId} and p.organization_id = ${owner.organizationId}`
        : sql`p.organization_id = ${owner.organizationId}`}
    order by p.created_at desc limit ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    at: r.at,
    amount: toDto(money(r.amount, r.currency as CurrencyCode)),
    status: r.status === "pending" ? "processing" : (r.status as WithdrawalView["status"]),
    to: r.bank ? `${r.bank} ••••${r.last4}` : null,
    note: r.provider === "manual" ? r.note : null,
    branchName: owner.kind === "organization" ? r.branch_name : null,
  }));
}

/** Balance and what is on its way to the bank. */
export async function payoutSummary(actor: Actor, owner: PayoutOwner): Promise<{ available: MoneyDto; pendingSettlement: MoneyDto; onTheWay: MoneyDto; minimum: MoneyDto }> {
  authorizeOwner(actor, owner, "payments.view");
  const sql = db();
  const info = await ownerInfo(sql, owner);
  const [available, [pending], pendingSettlement] = await Promise.all([
    balanceOf(sql, info, false),
    sql<{ total: bigint }[]> `select coalesce(sum(amount_minor), 0)::bigint as total from finance.payouts where ${ownedBy(sql, owner)} and status in ('pending', 'processing')`,
    settling(sql, info),
  ]);
  return {
    available: toDto(money(available, info.currency)),
    pendingSettlement: toDto(money(pendingSettlement, info.currency)),
    onTheWay: toDto(money(pending?.total ?? 0n, info.currency)),
    minimum: toDto(money(MIN_WITHDRAWAL_MINOR, info.currency)),
  };
}

async function reverse(tx: Tx, payoutId: string, status: "failed" | "reversed", reason: string): Promise<void> {
  const [p] = await tx<{ status: string; amount: bigint; currency: string; recipient_type: string; driver_id: string | null; organization_id: string | null; branch_id: string | null }[]>`
    select status, amount_minor as amount, currency, recipient_type, driver_id, organization_id, branch_id from finance.payouts where id = ${payoutId} for update`;
  if (!p || p.status === "failed" || p.status === "reversed") return;
  await tx`update finance.payouts set status = ${status}, failure_reason = ${reason.slice(0, 300)} where id = ${payoutId}`;
  const account = p.recipient_type === "driver" ? riderEarningsAccount(p.driver_id!) : p.recipient_type === "branch" ? branchSalesAccount(p.branch_id!) : businessSalesAccount(p.organization_id!);
  const c = p.currency as CurrencyCode;
  // The money goes back to their balance.
  await postJournal(tx, {
    kind: "payout_reversal",
    referenceType: "payout",
    referenceId: payoutId,
    idempotencyKey: `payout_reversal:${payoutId}`,
    memo: reason.slice(0, 200),
    entries: [
      { account: PAYSTACK_CLEARING, amount: money(p.amount, c) },
      { account, amount: money(-p.amount, c) },
    ],
  });
  await emitEvent(tx, { type: `payout.${status}`, aggregateType: "payout", aggregateId: payoutId, organizationId: p.organization_id });
}

async function markPaid(tx: Tx, payoutId: string): Promise<void> {
  const [p] = await tx<{ status: string; organization_id: string | null }[]>`select status, organization_id from finance.payouts where id = ${payoutId} for update`;
  if (!p || p.status === "paid" || p.status === "failed" || p.status === "reversed") return;
  await tx`update finance.payouts set status = 'paid', completed_at = now() where id = ${payoutId}`;
  await emitEvent(tx, { type: "payout.paid", aggregateType: "payout", aggregateId: payoutId, organizationId: p.organization_id });
}

/**
 * Sends money to the saved bank account. One withdrawal at a time; at least
 * ₦1,000; at most what is owed. Returns once Paystack has accepted it.
 */
export async function withdraw(actor: Actor, owner: PayoutOwner, amountMinor: bigint, pin: string, requestId: string): Promise<WithdrawalView["status"]> {
  authorizeOwner(actor, owner, "settlements.withdraw");
  if (!paystackConfigured()) throw new AppError("conflict", "payout.not_enabled", "Bank payouts aren't switched on yet.");
  const verifiedPinAt = await verifyWithdrawalPinForAction(actor, pin, requestId);
  const actorType = owner.kind === "driver" ? "driver" : "user";
  const prepared = await withTransaction({ actorId: actor.userId, actorType, requestId }, async (tx) => {
    await assertWithdrawalPinUnchanged(tx, actor.userId, verifiedPinAt);
    const info = await ownerInfo(tx, owner);
    // Lock the balance first: two taps can't withdraw the same money twice.
    const available = await balanceOf(tx, info, true);
    const minimum = money(MIN_WITHDRAWAL_MINOR, info.currency);
    if (amountMinor < MIN_WITHDRAWAL_MINOR) throw ValidationError("payout.too_small", `The smallest withdrawal is ${format(minimum, "en-NG", { hideZeroMinor: true })}.`, [{ field: "amount", issue: "Too small." }]);
    if (amountMinor > available) throw ConflictError("payout.more_than_balance", "That's more than your withdrawable balance. Earnings must complete their 24-hour settlement first.");
    const open = await tx`select 1 from finance.payouts where ${ownedBy(tx, owner)} and status in ('pending', 'processing')`;
    if (open.length > 0) throw ConflictError("payout.one_at_a_time", "Your last withdrawal is still on its way. You can withdraw again when it arrives.");
    const [account] = await tx<{ id: string; recipient: string }[]>`
      select id, provider_recipient_code as recipient from finance.payout_accounts where ${ownedBy(tx, owner)} and is_default and provider = 'paystack'`;
    if (!account) throw ConflictError("payout.no_account", "Add your bank account first.");

    const reference = `qr-wd-${randomUUID().replaceAll("-", "")}`;
    const [payout] = await tx<{ id: string }[]>`
      insert into finance.payouts (recipient_type, organization_id, driver_id, branch_id, payout_account_id, currency, amount_minor, provider, provider_transfer_reference, idempotency_key, status, recorded_by)
      values (${owner.kind}, ${owner.kind === "organization" || owner.kind === "branch" ? owner.organizationId : null}, ${owner.kind === "driver" ? owner.driverId : null}, ${owner.kind === "branch" ? owner.branchId : null}, ${account.id},
              ${info.currency}, ${amountMinor}, 'paystack', ${reference}, ${reference}, 'processing', ${actor.userId})
      returning id`;
    await postJournal(tx, {
      kind: owner.kind === "driver" ? "rider_payout" : owner.kind === "branch" ? "branch_payout" : "business_payout",
      referenceType: "payout",
      referenceId: payout!.id,
      idempotencyKey: `withdrawal:${payout!.id}`,
      memo: "Withdrawal to bank",
      createdBy: actor.userId,
      entries: [
        { account: info.account, amount: money(amountMinor, info.currency) },
        { account: PAYSTACK_CLEARING, amount: money(-amountMinor, info.currency) },
      ],
    });
    await recordAudit(tx, {
      actorId: actor.userId,
      organizationId: owner.kind === "organization" || owner.kind === "branch" ? owner.organizationId : null,
      action: "payout.withdrawal_started",
      resourceType: "payout",
      resourceId: payout!.id,
      after: { amountMinor: amountMinor.toString(), currency: info.currency },
    });
    return { payoutId: payout!.id, reference, recipient: account.recipient, currency: info.currency, label: info.label };
  });

  // Outside the transaction: never hold database locks while waiting on the internet.
  try {
    const t = await initiateTransfer({ amountMinor, currency: prepared.currency, recipientCode: prepared.recipient, reference: prepared.reference, reason: "Dehlivar earnings" });
    return await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
      await tx`update finance.payouts set provider_transfer_code = ${t.transferCode} where id = ${prepared.payoutId}`;
      if (t.status === "success") {
        await markPaid(tx, prepared.payoutId);
        return "paid" as const;
      }
      if (t.status === "failed" || t.status === "reversed") {
        await reverse(tx, prepared.payoutId, "failed", `Paystack said ${t.status}`);
        return "failed" as const;
      }
      // "pending" (normal) or "otp" (transfer approval is switched on in Paystack; an admin must finish it there).
      if (t.status === "otp") log.warn({ payoutId: prepared.payoutId }, "transfer needs OTP approval in Paystack; switch OTP off for automatic payouts");
      return "processing" as const;
    });
  } catch (error) {
    log.error({ err: error, payoutId: prepared.payoutId }, "transfer request to Paystack failed");
    // No clear answer (timeout, network, Paystack error): the transfer may have
    // gone through, so leave it "on its way" until Paystack's webhook settles it.
    if (!(error instanceof PaystackError) || !error.refused) return "processing";
    await withTransaction({ actorId: null, actorType: "system", requestId }, (tx) => reverse(tx, prepared.payoutId, "failed", error.message));
    throw new AppError("payment_provider", "payout.transfer_failed", "We couldn't send the money just now. Your balance is unchanged. Please try again later.");
  }
}

/** Paystack's transfer webhooks: transfer.success, transfer.failed, transfer.reversed. Safe to repeat. */
export async function applyTransferEvent(tx: Tx, event: string, reference: string, reason: string | null): Promise<boolean> {
  const [p] = await tx<{ id: string }[]>`select id from finance.payouts where provider = 'paystack' and provider_transfer_reference = ${reference}`;
  if (!p) return false;
  if (event === "transfer.success") await markPaid(tx, p.id);
  else if (event === "transfer.failed") await reverse(tx, p.id, "failed", reason ?? "The bank transfer failed");
  else if (event === "transfer.reversed") await reverse(tx, p.id, "reversed", reason ?? "The bank sent the money back");
  else return false;
  return true;
}

export type OpenWithdrawal = { id: string; at: Date; who: string; kind: "rider" | "business"; amount: MoneyDto; status: string; failure: string | null };

/** For admins: withdrawals on their way, and ones that failed recently. */
export async function listRecentWithdrawals(actor: Actor): Promise<OpenWithdrawal[]> {
  authorize(actor, "settlements.view");
  const rows = await db()<{ id: string; at: Date; who: string; kind: "rider" | "business"; amount: bigint; currency: string; status: string; failure: string | null }[]>`
    select p.id, p.created_at as at, coalesce(u.display_name, case when p.branch_id is not null then o.display_name || ' — ' || b.name else o.display_name end, 'Unknown') as who,
           case when p.driver_id is not null then 'rider' else 'business' end as kind, p.amount_minor as amount, p.currency, p.status, p.failure_reason as failure
    from finance.payouts p
    left join fleet.drivers d on d.id = p.driver_id left join identity.users u on u.id = d.user_id
    left join org.organizations o on o.id = p.organization_id and p.driver_id is null
    left join org.vendor_branches b on b.id = p.branch_id
    where p.provider = 'paystack' and (p.status in ('pending', 'processing') or (p.status in ('failed', 'reversed') and p.created_at > now() - interval '14 days'))
    order by p.created_at desc limit 50`;
  return rows.map((r) => ({ id: r.id, at: r.at, who: r.who, kind: r.kind, amount: toDto(money(r.amount, r.currency as CurrencyCode)), status: r.status, failure: r.failure }));
}
