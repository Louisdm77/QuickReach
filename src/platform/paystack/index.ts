import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { parsePaymentsEnv } from "../config/env";

/**
 * Minimal Paystack client (server only). Amounts are in the currency's minor
 * unit (kobo for NGN), exactly as Paystack expects. Nothing here decides
 * whether a payment counts: callers verify amounts and record results.
 */
const BASE = "https://api.paystack.co";

export class PaystackError extends Error {
  override name = "PaystackError";
  /** HTTP status of Paystack's answer; 0 when there was no answer (timeout or network). */
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
  /** Paystack clearly said no (so nothing happened on their side). */
  get refused(): boolean {
    return this.status >= 400 && this.status < 500;
  }
}

/** True when Paystack keys are configured for this environment. */
export function paystackConfigured(): boolean {
  try {
    parsePaymentsEnv(process.env);
    return true;
  } catch {
    return false;
  }
}

function secret(): string {
  return parsePaymentsEnv(process.env).PAYSTACK_SECRET_KEY;
}

/** True with Paystack test keys: no real money moves. */
export function paystackTestMode(): boolean {
  return paystackConfigured() && secret().startsWith("sk_test_");
}

/**
 * Paystack's test bank. In test mode Paystack checks only 3 real bank
 * accounts a day; accounts at this bank code don't count, so testing can
 * go on. Offered only with test keys, never in live mode.
 */
export const PAYSTACK_TEST_BANK: Bank = { name: "Paystack test bank (test mode only)", code: "001" };

/** The path for logs and errors: bank account numbers keep only their last 4 digits. */
export function redactPath(path: string): string {
  return path.replace(/(account_number=)(\d*)(\d{4})/g, (_m, key: string, head: string, last4: string) => `${key}${"*".repeat(head.length)}${last4}`);
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const shown = redactPath(path);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { authorization: `Bearer ${secret()}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
  } catch (error) {
    throw new PaystackError(`paystack ${shown} gave no answer: ${error instanceof Error ? error.message : "unknown"}`, 0);
  }
  const json = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: T } | null;
  if (!res.ok || !json?.status || json.data === undefined) {
    throw new PaystackError(`paystack ${shown} failed (${res.status}): ${json?.message ?? "no message"}`, res.status);
  }
  return json.data;
}

export async function initializeTransaction(input: {
  email: string;
  amountMinor: bigint;
  currency: string;
  reference: string;
  callbackUrl: string;
  metadata: Record<string, string>;
}): Promise<{ authorizationUrl: string }> {
  const data = await call<{ authorization_url: string }>("POST", "/transaction/initialize", {
    email: input.email,
    amount: input.amountMinor.toString(),
    currency: input.currency,
    reference: input.reference,
    callback_url: input.callbackUrl,
    metadata: input.metadata,
    channels: ["card", "bank", "ussd", "bank_transfer"],
  });
  return { authorizationUrl: data.authorization_url };
}

export type PaystackTransaction = {
  id: number;
  status: string;
  reference: string;
  amount: number;
  currency: string;
  fees: number | null;
  paid_at: string | null;
  channel: string | null;
};

export async function verifyTransaction(reference: string): Promise<PaystackTransaction> {
  return call<PaystackTransaction>("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
}

/**
 * Ask Paystack to refund a transaction. `refundReference` is our own unique
 * reference for this attempt (8 to 64 letters, digits, "_" or "-"), so an
 * attempt that got no clear answer can be looked up afterwards.
 */
export async function createRefund(input: { reference: string; amountMinor: bigint; merchantNote: string; refundReference?: string }): Promise<{ id: number; status: string }> {
  return call<{ id: number; status: string }>("POST", "/refund", {
    transaction: input.reference,
    amount: input.amountMinor.toString(),
    merchant_note: input.merchantNote,
    ...(input.refundReference ? { reference: input.refundReference } : {}),
  });
}

/** A refund as Paystack reports it. `status`: pending, processing, processed, failed, needs-attention (others possible). */
export type PaystackRefund = { id: number; status: string; amount: number; currency?: string };

const asRefund = (r: { id: number; status: string; amount: number | string; currency?: string }): PaystackRefund => ({
  id: Number(r.id),
  status: String(r.status),
  amount: Number(r.amount),
  ...(r.currency ? { currency: String(r.currency) } : {}),
});

/** One refund by Paystack's own refund id. */
export async function fetchRefund(id: string): Promise<PaystackRefund> {
  return asRefund(await call<{ id: number; status: string; amount: number }>("GET", `/refund/${encodeURIComponent(id)}`));
}

/** Refunds Paystack holds with our refund reference (empty if Paystack never created one). */
export async function findRefundsByReference(refundReference: string): Promise<PaystackRefund[]> {
  const rows = await call<{ id: number; status: string; amount: number }[]>("GET", `/refund?reference=${encodeURIComponent(refundReference)}`);
  return rows.map(asRefund);
}

/** Every refund Paystack holds for one transaction (by Paystack's transaction id). */
export async function listRefundsForTransaction(transactionId: string, currency: string): Promise<PaystackRefund[]> {
  const rows = await call<{ id: number; status: string; amount: number }[]>(
    "GET",
    `/refund?transaction=${encodeURIComponent(transactionId)}&currency=${encodeURIComponent(currency)}&perPage=100`,
  );
  return rows.map(asRefund);
}

// ------------------------------------------------------------ transfers

export type Bank = { name: string; code: string };
let bankCache: { at: number; banks: Bank[] } | null = null;

/** Nigerian banks Paystack can send money to (cached for 12 hours). */
export async function listBanks(): Promise<Bank[]> {
  if (bankCache && Date.now() - bankCache.at < 12 * 60 * 60 * 1000) return withTestBank(bankCache.banks);
  const data = await call<{ name: string; code: string; active: boolean; is_deleted?: boolean }[]>("GET", "/bank?country=nigeria&currency=NGN&perPage=200");
  const banks = data.filter((b) => b.active && !b.is_deleted).map((b) => ({ name: b.name, code: b.code }));
  bankCache = { at: Date.now(), banks };
  return withTestBank(banks);
}

function withTestBank(banks: Bank[]): Bank[] {
  if (!paystackTestMode() || banks.some((b) => b.code === PAYSTACK_TEST_BANK.code)) return banks;
  return [PAYSTACK_TEST_BANK, ...banks];
}

/** The name on a bank account, from the bank (so money never goes to a mistyped account). */
export async function resolveAccount(accountNumber: string, bankCode: string): Promise<{ accountName: string }> {
  const data = await call<{ account_name: string }>("GET", `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`);
  return { accountName: data.account_name };
}

export async function createTransferRecipient(input: { name: string; accountNumber: string; bankCode: string; currency: string }): Promise<{ recipientCode: string; bankName: string }> {
  const data = await call<{ recipient_code: string; details?: { bank_name?: string } }>("POST", "/transferrecipient", {
    type: "nuban",
    name: input.name,
    account_number: input.accountNumber,
    bank_code: input.bankCode,
    currency: input.currency,
  });
  return { recipientCode: data.recipient_code, bankName: data.details?.bank_name ?? "" };
}

/** Sends money from the Dehlivar Paystack balance. `reference` makes a retry safe. */
export async function initiateTransfer(input: { amountMinor: bigint; currency: string; recipientCode: string; reference: string; reason: string }): Promise<{ transferCode: string; status: string }> {
  const data = await call<{ transfer_code: string; status: string }>("POST", "/transfer", {
    source: "balance",
    amount: input.amountMinor.toString(),
    currency: input.currency,
    recipient: input.recipientCode,
    reference: input.reference,
    reason: input.reason,
  });
  return { transferCode: data.transfer_code, status: data.status };
}

/** Paystack signs each webhook body with HMAC-SHA512 using the secret key. */
export function verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
  if (!signature || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  const expected = createHmac("sha512", secret()).update(rawBody, "utf8").digest();
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
