import "server-only";
import { headers } from "next/headers";
import { logger } from "@/platform/logging";
import { consumeRateLimit, type RateLimitScope, subjectIdFor } from "@/platform/rate-limit/limiter";

/**
 * Limits on sign-in, sign-up, password-reset and two-step attempts, counted by
 * email (or account) and by internet address. Supabase's own limits can't do
 * this: every request reaches Supabase from Vercel's servers, not the person's
 * phone. Address limits are generous because many people on mobile data share
 * one address. If the counter itself fails, the attempt goes ahead (logged).
 */
type Check = { scope: RateLimitScope; subject: string; limit: number; windowSeconds: number };

const MINUTES_15 = 15 * 60;
const HOUR = 60 * 60;

export const ATTEMPT_LIMITS = {
  signInPerEmail: 10,
  signInPerAddress: 60,
  signUpPerAddress: 20,
  resetPerEmail: 3,
  resetPerAddress: 20,
  mfaPerAccount: 10,
} as const;

/** The caller's internet address as Vercel reports it ("unknown" outside Vercel). */
export async function callerAddress(): Promise<string> {
  const h = await headers();
  const raw = h.get("x-vercel-forwarded-for") ?? h.get("x-real-ip") ?? h.get("x-forwarded-for") ?? "";
  return raw.split(",")[0]?.trim() || "unknown";
}

async function check(checks: Check[]): Promise<string | null> {
  try {
    let wait = 0;
    for (const c of checks) {
      const r = await consumeRateLimit(c.scope, c.subject, c.limit, c.windowSeconds);
      if (!r.allowed) wait = Math.max(wait, r.retryAfterSeconds);
    }
    if (wait === 0) return null;
    const minutes = Math.max(1, Math.ceil(wait / 60));
    return `Too many attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`;
  } catch (error) {
    logger.warn({ err: error, module: "identity", operation: "attempt_limits" }, "attempt counter unavailable; allowing the attempt");
    return null;
  }
}

/** Returns a message to show when the limit is reached, or null to go ahead. */
export async function limitSignIn(email: string): Promise<string | null> {
  const address = await callerAddress();
  return check([
    { scope: "auth.sign_in.email", subject: subjectIdFor("email", email), limit: ATTEMPT_LIMITS.signInPerEmail, windowSeconds: MINUTES_15 },
    { scope: "auth.sign_in.ip", subject: subjectIdFor("ip", address), limit: ATTEMPT_LIMITS.signInPerAddress, windowSeconds: MINUTES_15 },
  ]);
}

export async function limitSignUp(): Promise<string | null> {
  const address = await callerAddress();
  return check([{ scope: "auth.sign_up.ip", subject: subjectIdFor("ip", address), limit: ATTEMPT_LIMITS.signUpPerAddress, windowSeconds: HOUR }]);
}

export async function limitPasswordReset(email: string): Promise<string | null> {
  const address = await callerAddress();
  return check([
    { scope: "auth.reset.email", subject: subjectIdFor("email", email), limit: ATTEMPT_LIMITS.resetPerEmail, windowSeconds: HOUR },
    { scope: "auth.reset.ip", subject: subjectIdFor("ip", address), limit: ATTEMPT_LIMITS.resetPerAddress, windowSeconds: HOUR },
  ]);
}

export async function limitMfa(userId: string): Promise<string | null> {
  return check([{ scope: "auth.mfa.user", subject: userId, limit: ATTEMPT_LIMITS.mfaPerAccount, windowSeconds: MINUTES_15 }]);
}
