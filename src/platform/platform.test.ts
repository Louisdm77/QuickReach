import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseServerEnv } from "./config/env";
import { AppError, ConflictError, NotFoundError, RateLimitedError, toErrorResponse } from "./errors";
import { assertValidIdempotencyKey, canonicalJson, decide, fingerprint } from "./idempotency";
import { isUuid, referenceCode, requestId, uuidv7 } from "./ids";
import { createLogger } from "./logging";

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

describe("server environment", () => {
  const valid = {
    APP_ENV: "development",
    APP_URL: "http://localhost:3000",
    NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    DATABASE_URL: "postgresql://localhost/db",
    PAYSTACK_SECRET_KEY: "sk_test_abc",
    PAYSTACK_PUBLIC_KEY: "pk_test_abc",
    TERMII_API_KEY: "k",
    TERMII_SENDER_ID: "QuickReach",
    GOOGLE_MAPS_SERVER_KEY: "g",
    UPSTASH_REDIS_REST_URL: "https://u.upstash.io",
    UPSTASH_REDIS_REST_TOKEN: "t",
  };

  it("accepts a complete development config", () => {
    expect(parseServerEnv(valid).APP_ENV).toBe("development");
  });

  it("refuses to start without required secrets, without printing values", () => {
    const { SUPABASE_SERVICE_ROLE_KEY: _omit, ...missing } = valid;
    expect(() => parseServerEnv({ ...missing, PAYSTACK_SECRET_KEY: "sk_test_SUPERSECRET" })).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
    try {
      parseServerEnv({ ...missing, PAYSTACK_SECRET_KEY: "sk_test_SUPERSECRET" });
    } catch (e) {
      expect(String(e)).not.toContain("SUPERSECRET");
    }
  });

  it("refuses test payment keys and plain http in production", () => {
    expect(() => parseServerEnv({ ...valid, APP_ENV: "production", APP_URL: "https://quickreach.ng" })).toThrow(/test payment keys/);
    expect(() =>
      parseServerEnv({ ...valid, APP_ENV: "production", PAYSTACK_SECRET_KEY: "sk_live_x", PAYSTACK_PUBLIC_KEY: "pk_live_x" }),
    ).toThrow(/https/);
  });
});
