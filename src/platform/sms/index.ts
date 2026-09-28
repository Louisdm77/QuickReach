import "server-only";
import { parseSmsEnv } from "../config/env";

/**
 * Sending text messages (Termii, a Nigerian SMS provider). Server only.
 * Uses the "dnd" route so messages reach numbers on Do-Not-Disturb, which
 * needs a sender ID approved by Termii.
 */
export class SmsError extends Error {
  override name = "SmsError";
}

export function smsConfigured(): boolean {
  try {
    parseSmsEnv(process.env);
    return true;
  } catch {
    return false;
  }
}

export async function sendSms(toE164: string, text: string): Promise<{ messageId: string }> {
  const env = parseSmsEnv(process.env);
  const base = (process.env.TERMII_BASE_URL || "https://api.ng.termii.com").replace(/\/$/, "");
  const res = await fetch(`${base}/api/sms/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ api_key: env.TERMII_API_KEY, to: toE164.replace(/^\+/, ""), from: env.TERMII_SENDER_ID, sms: text, type: "plain", channel: "dnd" }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as { message_id?: string; message?: string; code?: string } | null;
  if (!res.ok || !body?.message_id) throw new SmsError(`termii send failed (${res.status}): ${body?.message ?? "no message"}`);
  return { messageId: body.message_id };
}
