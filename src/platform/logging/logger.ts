import * as Sentry from "@sentry/nextjs";
import pino, { type Logger } from "pino";

/**
 * Structured JSON logger (constitution section 48).
 *
 * Redaction is by field name, applied everywhere, so secrets and personal data
 * cannot reach log storage even if someone logs a whole object by mistake.
 */
export const REDACTED_PATHS = [
  "password",
  "*.password",
  "token",
  "*.token",
  "accessToken",
  "*.accessToken",
  "refreshToken",
  "*.refreshToken",
  "authorization",
  "*.authorization",
  "headers.authorization",
  "headers.cookie",
  "cookie",
  "*.cookie",
  "secret",
  "*.secret",
  "apiKey",
  "*.apiKey",
  "api_key",
  "*.api_key",
  "otp",
  "*.otp",
  "pin",
  "*.pin",
  "phone",
  "*.phone",
  "email",
  "*.email",
  "address",
  "*.address",
  "latitude",
  "*.latitude",
  "longitude",
  "*.longitude",
  "card",
  "*.card",
  "bvn",
  "*.bvn",
  "nin",
  "*.nin",
] as const;

const LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;

/**
 * Logging must never take the app down: an unknown or badly pasted LOG_LEVEL
 * (for example with quotes, spaces or capitals) falls back to "info".
 */
export function resolveLogLevel(raw: string | undefined): string {
  const cleaned = (raw ?? "").trim().replace(/^["']|["']$/g, "").trim().toLowerCase();
  return (LEVELS as readonly string[]).includes(cleaned) ? cleaned : "info";
}

/** What an "error" or "fatal" log line sends to error monitoring: never the whole logged object. */
export type ErrorReport = { message: string; error: Error | null; context: Record<string, string> };
export type ErrorReporter = (report: ErrorReport) => void;

/** Only these fields of a logged object go to error monitoring (ids, never personal data). */
const REPORTED_FIELDS = ["module", "operation", "requestId", "actorType", "refundId", "payoutId", "reference", "orderId", "deliveryId"] as const;

/** Sends to Sentry; does nothing when Sentry isn't configured (no DSN), and never throws. */
export const sentryReporter: ErrorReporter = ({ message, error, context }) => {
  try {
    Sentry.withScope((scope) => {
      scope.setLevel("error");
      scope.setContext("log", context);
      for (const [key, value] of Object.entries(context)) if (key === "module" || key === "operation") scope.setTag(key, value);
      if (error) {
        scope.setExtra("log_message", message);
        Sentry.captureException(error);
      } else {
        Sentry.captureMessage(message || "error logged");
      }
    });
  } catch {
    // Monitoring must never break the request that logged the error.
  }
};

/** Picks the error and the safe context out of a pino call's arguments. */
export function toErrorReport(args: unknown[], bindings: Record<string, unknown>): ErrorReport {
  const [first, ...rest] = args;
  const obj = first && typeof first === "object" && !(first instanceof Error) ? (first as Record<string, unknown>) : {};
  const error = first instanceof Error ? first : obj.err instanceof Error ? obj.err : null;
  const message = typeof first === "string" ? first : typeof rest[0] === "string" ? rest[0] : error?.message ?? "";
  const context: Record<string, string> = {};
  for (const key of REPORTED_FIELDS) {
    const value = obj[key] ?? bindings[key];
    if (typeof value === "string" || typeof value === "number") context[key] = String(value);
  }
  return { message, error, context };
}

export function createLogger(options: { level?: string; destination?: pino.DestinationStream; report?: ErrorReporter } = {}): Logger {
  const report = options.report ?? sentryReporter;
  return pino(
    {
      level: resolveLogLevel(options.level ?? process.env.LOG_LEVEL),
      base: { service: "quickreach", env: process.env.APP_ENV ?? "development" },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: [...REDACTED_PATHS], censor: "[redacted]" },
      formatters: { level: (label) => ({ level: label }) },
      serializers: { err: pino.stdSerializers.err },
      hooks: {
        // "error" and "fatal" lines also go to error monitoring, so handled
        // failures (webhooks, refunds, withdrawals) raise an alert too.
        logMethod(args, method, level) {
          if (level >= 50) report(toErrorReport(args, this.bindings()));
          method.apply(this, args);
        },
      },
    },
    options.destination,
  );
}

export const logger: Logger = createLogger();

export type LogContext = {
  requestId?: string;
  module?: string;
  operation?: string;
  actorId?: string;
  actorType?: string;
};

/** Child logger carrying request and domain context on every line. */
export function withContext(context: LogContext, base: Logger = logger): Logger {
  return base.child(Object.fromEntries(Object.entries(context).filter(([, v]) => v !== undefined)));
}
