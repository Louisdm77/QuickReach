import "server-only";
import { z } from "zod";
import { withLegacySupabaseNames } from "./connection";

export { supabaseConnection } from "./connection";

/**
 * Server environment, validated on first use.
 *
 * Split into groups so each integration is only required once the feature that
 * needs it exists: the app can run with just the core group, and a payments
 * call fails loudly if Paystack keys are missing instead of the whole site
 * refusing to start.
 *
 * Error messages name the missing keys but never print their values.
 */
function parse<T extends z.ZodType>(schema: T, source: Record<string, string | undefined>, group: string): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`Invalid ${group} environment:\n  ${problems.join("\n  ")}`);
  }
  return result.data;
}

// --------------------------------------------------------------------- core
const coreSchema = z
  .object({
    APP_ENV: z.enum(["development", "staging", "production"]),
    APP_URL: z.url(),
    // Optional and forgiving: the logger falls back to "info" for any unrecognised value.
    LOG_LEVEL: z.string().optional(),
    // Supabase project URL and "anon"/"publishable" key. Only used on the server
    // (no browser code talks to Supabase), so they carry no NEXT_PUBLIC_ prefix
    // and can be stored as Sensitive in Vercel.
    SUPABASE_URL: z.url(),
    SUPABASE_ANON_KEY: z.string().min(20),
    // Server-only pooled Postgres connection (Supabase transaction pooler, port 6543).
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgres:// connection string"),
  })
  .superRefine((env, ctx) => {
    if (env.APP_ENV === "production" && env.APP_URL.startsWith("http://")) {
      ctx.addIssue({ code: "custom", path: ["APP_URL"], message: "production must use https" });
    }
  });

export type CoreEnv = z.infer<typeof coreSchema>;

export const parseCoreEnv = (source: Record<string, string | undefined>): CoreEnv =>
  parse(coreSchema, withLegacySupabaseNames(source), "core");

let core: CoreEnv | undefined;
export function coreEnv(): CoreEnv {
  core ??= parseCoreEnv(process.env);
  return core;
}

// ----------------------------------------------------------------- payments
const paymentsSchema = z
  .object({
    APP_ENV: z.enum(["development", "staging", "production"]),
    PAYSTACK_SECRET_KEY: z.string().regex(/^sk_(test|live)_/, "must be a Paystack secret key"),
    PAYSTACK_PUBLIC_KEY: z.string().regex(/^pk_(test|live)_/, "must be a Paystack public key"),
  })
  .superRefine((env, ctx) => {
    const live = env.PAYSTACK_SECRET_KEY.startsWith("sk_live_") && env.PAYSTACK_PUBLIC_KEY.startsWith("pk_live_");
    if (env.APP_ENV === "production" && !live) {
      ctx.addIssue({ code: "custom", path: ["PAYSTACK_SECRET_KEY"], message: "test payment keys are not allowed in production" });
    }
    if (env.APP_ENV !== "production" && (env.PAYSTACK_SECRET_KEY.startsWith("sk_live_") || env.PAYSTACK_PUBLIC_KEY.startsWith("pk_live_"))) {
      ctx.addIssue({ code: "custom", path: ["PAYSTACK_SECRET_KEY"], message: "live payment keys are only allowed in production" });
    }
  });

export type PaymentsEnv = z.infer<typeof paymentsSchema>;
export const parsePaymentsEnv = (source: Record<string, string | undefined>): PaymentsEnv => parse(paymentsSchema, source, "payments");

// ---------------------------------------------------------------- messaging
const smsSchema = z.object({
  SMS_PROVIDER: z.enum(["termii"]).default("termii"),
  TERMII_API_KEY: z.string().min(1),
  TERMII_SENDER_ID: z.string().min(1).max(11),
});
export const parseSmsEnv = (source: Record<string, string | undefined>) => parse(smsSchema, source, "SMS");

// --------------------------------------------------------------------- maps
const mapsSchema = z.object({
  MAP_PROVIDER: z.enum(["google", "mapbox"]).default("google"),
  GOOGLE_MAPS_SERVER_KEY: z.string().min(1),
});
export const parseMapsEnv = (source: Record<string, string | undefined>) => parse(mapsSchema, source, "maps");

// ------------------------------------------------------------ rate limiting
const rateLimitSchema = z.object({
  UPSTASH_REDIS_REST_URL: z.url(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
});
export const parseRateLimitEnv = (source: Record<string, string | undefined>) => parse(rateLimitSchema, source, "rate limit");
