import "server-only";
import { z } from "zod";

/**
 * Server environment, validated once at first use.
 *
 * The app refuses to run with missing secrets, and refuses to run in production
 * with test-mode payment keys (constitution sections 57 and 58).
 */
const serverEnvSchema = z
  .object({
    APP_ENV: z.enum(["development", "staging", "production"]),
    APP_URL: z.url(),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
    DATABASE_URL: z.string().startsWith("postgres"),

    PAYSTACK_SECRET_KEY: z.string().regex(/^sk_(test|live)_/, "must be a Paystack secret key"),
    PAYSTACK_PUBLIC_KEY: z.string().regex(/^pk_(test|live)_/, "must be a Paystack public key"),

    SMS_PROVIDER: z.enum(["termii"]).default("termii"),
    TERMII_API_KEY: z.string().min(1),
    TERMII_SENDER_ID: z.string().min(1).max(11),

    MAP_PROVIDER: z.enum(["google", "mapbox"]).default("google"),
    GOOGLE_MAPS_SERVER_KEY: z.string().min(1),

    UPSTASH_REDIS_REST_URL: z.url(),
    UPSTASH_REDIS_REST_TOKEN: z.string().min(1),

    SENTRY_DSN: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.APP_ENV !== "production") return;
    if (env.PAYSTACK_SECRET_KEY.startsWith("sk_test_") || env.PAYSTACK_PUBLIC_KEY.startsWith("pk_test_")) {
      ctx.addIssue({ code: "custom", path: ["PAYSTACK_SECRET_KEY"], message: "test payment keys are not allowed in production" });
    }
    if (env.APP_URL.startsWith("http://")) {
      ctx.addIssue({ code: "custom", path: ["APP_URL"], message: "production must use https" });
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    // Report which keys are wrong without ever printing their values.
    const problems = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`Invalid server environment:\n  ${problems.join("\n  ")}`);
  }
  return result.data;
}

let cached: ServerEnv | undefined;

export function serverEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
