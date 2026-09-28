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

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${secret()}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: T } | null;
  if (!res.ok || !json?.status || json.data === undefined) {
    throw new PaystackError(`paystack ${path} failed (${res.status}): ${json?.message ?? "no message"}`);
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

export async function createRefund(input: { reference: string; amountMinor: bigint; merchantNote: string }): Promise<{ id: number; status: string }> {
  return call<{ id: number; status: string }>("POST", "/refund", {
    transaction: input.reference,
    amount: input.amountMinor.toString(),
    merchant_note: input.merchantNote,
  });
}

/** Paystack signs each webhook body with HMAC-SHA512 using the secret key. */
export function verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
  if (!signature || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  const expected = createHmac("sha512", secret()).update(rawBody, "utf8").digest();
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
