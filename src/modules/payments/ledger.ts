import "server-only";
import type { Tx } from "@/platform/db";
import type { Money } from "@/platform/money";

/**
 * Double-entry ledger. Every movement of money is a journal whose entries sum
 * to zero per currency (the database refuses anything else at commit).
 * Sign convention: positive = debit, negative = credit.
 *   asset / expense accounts grow with debits;
 *   liability / revenue accounts grow with credits (their balances are negative).
 */
export type AccountKey = {
  ownerType: "platform" | "organization" | "branch" | "driver" | "provider" | "customer";
  ownerId: string | null;
  purpose: string;
  kind: "asset" | "liability" | "revenue" | "expense";
};

export async function ensureAccount(tx: Tx, key: AccountKey, currency: string): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into finance.ledger_accounts (owner_type, owner_id, purpose, kind, currency)
    values (${key.ownerType}, ${key.ownerId}, ${key.purpose}, ${key.kind}, ${currency})
    on conflict on constraint ledger_accounts_unique do update set purpose = excluded.purpose
    returning id`;
  return row!.id;
}

export type JournalInput = {
  kind: string;
  referenceType: string;
  referenceId: string;
  /** Posting the same key twice is a no-op, so retries never double-count. */
  idempotencyKey: string;
  memo?: string;
  createdBy?: string | null;
  /** Optional event time for backdated ledger fixtures; normal postings use database time. */
  occurredAt?: Date;
  entries: { account: AccountKey; amount: Money }[];
};

/** Posts a balanced journal. Returns its id, or the existing one for a repeated key. */
export async function postJournal(tx: Tx, input: JournalInput): Promise<string> {
  const [existing] = await tx<{ id: string }[]>`select id from finance.ledger_journals where idempotency_key = ${input.idempotencyKey}`;
  if (existing) return existing.id;
  const [journal] = await tx<{ id: string }[]>`
    insert into finance.ledger_journals (kind, reference_type, reference_id, idempotency_key, memo, created_by, occurred_at)
    values (${input.kind}, ${input.referenceType}, ${input.referenceId}, ${input.idempotencyKey}, ${input.memo ?? null}, ${input.createdBy ?? null}, coalesce(${input.occurredAt ?? null}, now()))
    returning id`;
  for (const e of input.entries) {
    if (e.amount.amountMinor === 0n) continue;
    const accountId = await ensureAccount(tx, e.account, e.amount.currency);
    await tx`
      insert into finance.ledger_entries (journal_id, account_id, currency, amount_minor)
      values (${journal!.id}, ${accountId}, ${e.amount.currency}, ${e.amount.amountMinor})`;
  }
  return journal!.id;
}

export const riderEarningsAccount = (driverId: string): AccountKey => ({ ownerType: "driver", ownerId: driverId, purpose: "earnings_payable", kind: "liability" });
export const RIDER_PAY_EXPENSE: AccountKey = { ownerType: "platform", ownerId: null, purpose: "rider_pay", kind: "expense" };
export const PLATFORM_BANK: AccountKey = { ownerType: "platform", ownerId: null, purpose: "bank", kind: "asset" };
export const PAYSTACK_CLEARING: AccountKey = { ownerType: "platform", ownerId: null, purpose: "paystack_clearing", kind: "asset" };
