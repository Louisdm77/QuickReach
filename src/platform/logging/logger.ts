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

export function createLogger(options: { level?: string; destination?: pino.DestinationStream } = {}): Logger {
  return pino(
    {
      level: resolveLogLevel(options.level ?? process.env.LOG_LEVEL),
      base: { service: "quickreach", env: process.env.APP_ENV ?? "development" },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: [...REDACTED_PATHS], censor: "[redacted]" },
      formatters: { level: (label) => ({ level: label }) },
      serializers: { err: pino.stdSerializers.err },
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
