import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseCoreEnv, parsePaymentsEnv, supabaseConnection } from "./config/env";
import { AppError, ConflictError, NotFoundError, RateLimitedError, toErrorResponse } from "./errors";
import { assertValidIdempotencyKey, canonicalJson, decide, fingerprint } from "./idempotency";
import { isUuid, referenceCode, requestId, uuidv7 } from "./ids";
import { createLogger, type ErrorReport, resolveLogLevel } from "./logging";

describe("error responses", () => {
  it("never leaks internals from unknown errors", () => {
    const res = toErrorResponse(new Error('relation "orders" does not exist at /srv/db.ts:42'), "req_1");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/relation|orders|db\.ts/);
    expect(res.body.error.request_id).toBe("req_1");
  });

  it("maps typed errors to their status and public message only", () => {
    const err = ConflictError("delivery.already_assigned", "This job was taken by another rider.", { driverId: "secret" });
    const res = toErrorResponse(err, "req_2");
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("delivery.already_assigned");
    expect(JSON.stringify(res.body)).not.toContain("secret");
  });

  it("uses the same response for not-found and not-yours", () => {
    expect(toErrorResponse(NotFoundError("order"), "r").status).toBe(404);
  });

  it("adds retry-after for rate limits", () => {
    expect(toErrorResponse(RateLimitedError(30), "r").headers["retry-after"]).toBe("30");
  });

  it("turns zod failures into field-level validation errors", () => {
    const parsed = z.object({ quantity: z.number().int().positive() }).safeParse({ quantity: -1 });
    expect(parsed.success).toBe(false);
    const res = toErrorResponse(parsed.error, "r");
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]?.field).toBe("quantity");
  });

  it("AppError keeps its kind", () => {
    expect(new AppError("forbidden", "x", "y").httpStatus).toBe(403);
  });
});

describe("ids", () => {
  it("generates sortable UUIDv7", () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(isUuid(a)).toBe(true);
    expect(a[14]).toBe("7");
    expect(a < b).toBe(true);
  });

  it("generates readable reference codes without look-alike characters", () => {
    for (let i = 0; i < 200; i++) {
      expect(referenceCode("QR")).toMatch(/^QR-[2-9A-HJKMNP-Z]{7}$/);
    }
    expect(() => referenceCode("qr")).toThrow();
  });

  it("prefixes request ids", () => {
    expect(requestId()).toMatch(/^req_[0-9a-f]{32}$/);
  });
});

describe("idempotency", () => {
  it("validates keys", () => {
    expect(() => assertValidIdempotencyKey(undefined)).toThrow(AppError);
    expect(() => assertValidIdempotencyKey("short")).toThrow(AppError);
    expect(assertValidIdempotencyKey("a1b2c3d4e5f6g7h8")).toBe("a1b2c3d4e5f6g7h8");
  });

  it("fingerprints logically equal bodies identically", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(fingerprint("post", "/v1/deliveries", { a: 1, b: 2 })).toBe(fingerprint("POST", "/v1/deliveries", { b: 2, a: 1 }));
    expect(fingerprint("POST", "/v1/deliveries", { a: 1 })).not.toBe(fingerprint("POST", "/v1/deliveries", { a: 2 }));
  });

  it("replays completed requests and rejects key reuse with a different body", () => {
    const fp = fingerprint("POST", "/x", { a: 1 });
    expect(decide(null, fp)).toEqual({ action: "execute" });
    expect(decide({ status: "completed", fingerprint: fp, response: { id: 1 } }, fp)).toEqual({ action: "replay", response: { id: 1 } });
    expect(decide({ status: "in_progress", fingerprint: fp }, fp)).toEqual({ action: "wait" });
    expect(() => decide({ status: "completed", fingerprint: fp, response: {} }, "other")).toThrow(/different request/);
  });
});

describe("logger redaction", () => {
  it("never writes secrets or personal data", () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const log = createLogger({ level: "info", destination: sink });
    log.info({ password: "hunter2", user: { phone: "+2348012345678", token: "abc" }, headers: { authorization: "Bearer x" } }, "login");
    const out = lines.join("");
    expect(out).not.toContain("hunter2");
    expect(out).not.toContain("+2348012345678");
    expect(out).not.toContain("Bearer x");
    expect(out).toContain("[redacted]");
  });
});

describe("error monitoring", () => {
  const quietSink = new Writable({ write(_chunk, _enc, cb) { cb(); } });

  it("sends error and fatal lines to monitoring, with the error and only safe ids", () => {
    const reports: ErrorReport[] = [];
    const log = createLogger({ level: "info", destination: quietSink, report: (r) => reports.push(r) }).child({ module: "payments", requestId: "req_9" });
    const failure = new Error("paystack /refund failed (400)");
    log.error({ err: failure, refundId: "rf_1", phone: "+2348012345678", email: "a@b.c" }, "refund request to Paystack failed");
    log.fatal("database unreachable");
    expect(reports).toHaveLength(2);
    expect(reports[0]!.error).toBe(failure);
    expect(reports[0]!.message).toBe("refund request to Paystack failed");
    expect(reports[0]!.context).toEqual({ module: "payments", requestId: "req_9", refundId: "rf_1" });
    expect(JSON.stringify(reports)).not.toContain("+2348012345678");
    expect(JSON.stringify(reports)).not.toContain("a@b.c");
    expect(reports[1]!).toMatchObject({ message: "database unreachable", error: null });
  });

  it("leaves warnings and info out of monitoring", () => {
    const reports: ErrorReport[] = [];
    const log = createLogger({ level: "debug", destination: quietSink, report: (r) => reports.push(r) });
    log.warn({ err: new Error("slow") }, "retrying");
    log.info("started");
    expect(reports).toHaveLength(0);
  });

  it("still writes the log line through the real reporter when Sentry isn't set up", () => {
    const lines: string[] = [];
    const sink = new Writable({ write(chunk, _enc, cb) { lines.push(String(chunk)); cb(); } });
    const log = createLogger({ level: "info", destination: sink }); // the default Sentry reporter, no DSN in tests
    expect(() => log.error({ err: new Error("x") }, "kept")).not.toThrow();
    expect(lines.join("")).toContain("kept");
  });
});

describe("server environment", () => {
  const core = {
    APP_ENV: "development",
    APP_URL: "http://localhost:3000",
    SUPABASE_URL: "https://x.supabase.co",
    SUPABASE_ANON_KEY: "anon-key-0123456789abcdef",
    DATABASE_URL: "postgresql://localhost/db",
  };

  it("accepts a complete core config", () => {
    expect(parseCoreEnv(core).APP_ENV).toBe("development");
  });

  it("refuses to start without the database, without printing secret values", () => {
    const { DATABASE_URL: _omit, ...missing } = core;
    expect(() => parseCoreEnv({ ...missing, SUPABASE_ANON_KEY: "SUPERSECRETVALUE-123456" })).toThrow(/DATABASE_URL/);
    try {
      parseCoreEnv({ ...missing, SUPABASE_ANON_KEY: "SUPERSECRETVALUE-123456" });
    } catch (e) {
      expect(String(e)).not.toContain("SUPERSECRETVALUE");
    }
  });

  it("still accepts the older NEXT_PUBLIC_ Supabase names", () => {
    const { SUPABASE_URL: u, SUPABASE_ANON_KEY: k, ...rest } = core;
    const env = parseCoreEnv({ ...rest, NEXT_PUBLIC_SUPABASE_URL: u, NEXT_PUBLIC_SUPABASE_ANON_KEY: k });
    expect(env.SUPABASE_URL).toBe(u);
    expect(supabaseConnection({ NEXT_PUBLIC_SUPABASE_URL: u }).url).toBe(u);
    expect(supabaseConnection({ SUPABASE_URL: "https://new.supabase.co", NEXT_PUBLIC_SUPABASE_URL: u }).url).toBe("https://new.supabase.co");
  });

  it("refuses plain http in production", () => {
    expect(() => parseCoreEnv({ ...core, APP_ENV: "production" })).toThrow(/https/);
  });

  it("keeps test and live payment keys in their own environments", () => {
    const test = { PAYSTACK_SECRET_KEY: "sk_test_x", PAYSTACK_PUBLIC_KEY: "pk_test_x" };
    const live = { PAYSTACK_SECRET_KEY: "sk_live_x", PAYSTACK_PUBLIC_KEY: "pk_live_x" };
    expect(() => parsePaymentsEnv({ APP_ENV: "production", ...test })).toThrow(/test payment keys/);
    expect(() => parsePaymentsEnv({ APP_ENV: "staging", ...live })).toThrow(/live payment keys/);
    expect(parsePaymentsEnv({ APP_ENV: "staging", ...test }).PAYSTACK_SECRET_KEY).toBe("sk_test_x");
    expect(parsePaymentsEnv({ APP_ENV: "production", ...live }).PAYSTACK_SECRET_KEY).toBe("sk_live_x");
  });
});

describe("log level", () => {
  it.each([
    [undefined, "info"],
    ["", "info"],
    ["debug", "debug"],
    [" WARN ", "warn"],
    ['"info"', "info"],
    ["verbose", "info"],
  ])("%j -> %s", (raw, expected) => {
    expect(resolveLogLevel(raw)).toBe(expected);
  });

  it("never throws when creating the logger, whatever LOG_LEVEL holds", () => {
    expect(() => createLogger({ level: "not-a-level" })).not.toThrow();
  });
});

describe("settings tolerate a messy LOG_LEVEL", () => {
  it("does not reject the core config because of LOG_LEVEL", () => {
    expect(() =>
      parseCoreEnv({
        APP_ENV: "staging",
        APP_URL: "https://quickreach-three.vercel.app",
        SUPABASE_URL: "https://x.supabase.co",
        SUPABASE_ANON_KEY: "anon-key-0123456789abcdef",
        DATABASE_URL: "postgresql://localhost/db",
        LOG_LEVEL: '"info"',
      }),
    ).not.toThrow();
  });
});
