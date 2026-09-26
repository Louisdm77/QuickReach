import { createHash } from "node:crypto";
import { IdempotencyMismatchError, ValidationError } from "../errors";

/**
 * Idempotency (constitution section 50).
 *
 * A client sends an `Idempotency-Key` with every request that creates money
 * movements or deliveries. The server stores (scope, key) -> request fingerprint
 * and the first response. A retry with the same key and body gets the stored
 * response; the same key with a different body is rejected.
 *
 * This file holds the pure parts: key validation, canonical fingerprinting and
 * the replay decision. Storage lives in the `platform.idempotency_keys` table.
 */
const KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function assertValidIdempotencyKey(key: string | null | undefined): string {
  if (!key || !KEY_RE.test(key)) {
    throw ValidationError("idempotency.key_invalid", "A valid Idempotency-Key header (16-128 URL-safe characters) is required.");
  }
  return key;
}

/** Stable JSON: object keys sorted recursively so logically equal bodies hash equally. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === "bigint") return v.toString();
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return v;
  });
}

export function fingerprint(method: string, path: string, body: unknown): string {
  return createHash("sha256").update(`${method.toUpperCase()} ${path}\n${canonicalJson(body ?? null)}`).digest("hex");
}

export type StoredIdempotencyRecord<R> =
  | { status: "in_progress"; fingerprint: string }
  | { status: "completed"; fingerprint: string; response: R };

export type IdempotencyDecision<R> =
  | { action: "execute" }
  | { action: "replay"; response: R }
  | { action: "wait" };

/** What to do with an incoming request given what is already stored for its key. */
export function decide<R>(stored: StoredIdempotencyRecord<R> | null, incomingFingerprint: string): IdempotencyDecision<R> {
  if (!stored) return { action: "execute" };
  if (stored.fingerprint !== incomingFingerprint) throw IdempotencyMismatchError();
  if (stored.status === "completed") return { action: "replay", response: stored.response };
  return { action: "wait" };
}
