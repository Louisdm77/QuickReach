/**
 * Identifier helpers.
 *
 * - UUIDv7: time-ordered, index-friendly primary keys (RFC 9562). The database
 *   generates them by default; this is for ids created in application code
 *   (client action ids, idempotency keys, outbox events).
 * - Reference codes: short human-facing codes such as "QR-7K3M9P" for orders and
 *   deliveries. They use an alphabet without look-alike characters (no 0/O, 1/I/L).
 */
export function uuidv7(now: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let ts = BigInt(now);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(ts & 0xffn);
    ts >>= 8n;
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70; // version 7
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isUuid = (value: string): boolean => UUID_RE.test(value);

const REFERENCE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** Random reference code. Uniqueness is guaranteed by a DB unique index, with retry on collision. */
export function referenceCode(prefix: string, length = 7): string {
  if (!/^[A-Z]{2,4}$/.test(prefix)) throw new Error("prefix must be 2-4 uppercase letters");
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let code = "";
  for (const b of bytes) code += REFERENCE_ALPHABET[b % REFERENCE_ALPHABET.length];
  return `${prefix}-${code}`;
}

/** Request ids are UUIDv7 with a prefix so they are recognizable in logs and support tickets. */
export const requestId = (): string => `req_${uuidv7().replaceAll("-", "")}`;

export function isValidRequestId(value: string): boolean {
  return /^[A-Za-z0-9_-]{8,64}$/.test(value);
}
