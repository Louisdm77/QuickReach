import "server-only";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Actor } from "@/modules/access";
import { db, type Tx, withTransaction } from "@/platform/db";
import { ConflictError, ForbiddenError, ValidationError } from "@/platform/errors";
import { recordAudit } from "@/platform/events";

const PIN_BYTES = 64;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

type PinCheck = { ok: true; updatedAt: Date } | { ok: false; reason: "not_set" | "locked" | "incorrect" };

function validatePin(pin: string): void {
  if (!/^\d{6}$/.test(pin) || /^([0-9])\1{5}$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) {
    throw ValidationError("payout.pin_format", "Choose a six-digit PIN that is not a simple sequence or repeated digit.");
  }
}

function hashPin(pin: string, salt: Buffer): Buffer {
  const pepper = process.env.DATABASE_URL;
  if (!pepper) throw new Error("DATABASE_URL is required to verify withdrawal PINs.");
  const keyedSalt = createHmac("sha256", pepper).update(salt).digest();
  return scryptSync(pin, keyedSalt, PIN_BYTES);
}

export async function hasWithdrawalPin(actor: Actor): Promise<boolean> {
  const [row] = await db()<{ exists: boolean }[]>`
    select exists(select 1 from finance.withdrawal_pins where user_id = ${actor.userId}) as exists`;
  return row?.exists ?? false;
}

async function checkPin(tx: Tx, userId: string, pin: string): Promise<PinCheck> {
  if (!/^\d{6}$/.test(pin)) return { ok: false, reason: "incorrect" };
  const [row] = await tx<{ pin_hash: Buffer; pin_salt: Buffer; failed_attempts: number; locked_until: Date | null }[]>`
    select pin_hash, pin_salt, failed_attempts, locked_until
    from finance.withdrawal_pins where user_id = ${userId} for update`;
  if (!row) return { ok: false, reason: "not_set" };
  if (row.locked_until && row.locked_until.getTime() > Date.now()) return { ok: false, reason: "locked" };
  const actual = hashPin(pin, row.pin_salt);
  const valid = actual.length === row.pin_hash.length && timingSafeEqual(actual, row.pin_hash);
  if (!valid) {
    const attempts = row.locked_until ? 1 : row.failed_attempts + 1;
    await tx`
      update finance.withdrawal_pins
      set failed_attempts = ${Math.min(attempts, MAX_ATTEMPTS)},
          locked_until = case when ${attempts} >= ${MAX_ATTEMPTS} then now() + make_interval(mins => ${LOCK_MINUTES}) else null end
      where user_id = ${userId}`;
    return { ok: false, reason: "incorrect" };
  }
  const [updated] = await tx<{ updated_at: Date }[]>`
    update finance.withdrawal_pins
    set failed_attempts = 0, locked_until = null, last_used_at = now()
    where user_id = ${userId} returning updated_at`;
  return { ok: true, updatedAt: updated!.updated_at };
}

/** Verify and commit attempt counters before the money transaction begins. */
export async function verifyWithdrawalPinForAction(actor: Actor, pin: string, requestId: string): Promise<Date> {
  const result = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, (tx) => checkPin(tx, actor.userId, pin));
  if (!result.ok) {
    if (result.reason === "not_set") throw ConflictError("payout.pin_not_set", "Set your personal withdrawal PIN before withdrawing.");
    if (result.reason === "locked") throw ValidationError("payout.pin_locked", "Too many incorrect PIN attempts. Try again in 15 minutes.");
    throw ValidationError("payout.pin_incorrect", "The withdrawal PIN is incorrect.");
  }
  return result.updatedAt;
}

/** Lock the PIN row in the money transaction and reject if it changed after verification. */
export async function assertWithdrawalPinUnchanged(tx: Tx, userId: string, verifiedAt: Date): Promise<void> {
  const [row] = await tx<{ updated_at: Date }[]>`
    select updated_at from finance.withdrawal_pins where user_id = ${userId} for update`;
  if (!row || row.updated_at.getTime() !== verifiedAt.getTime()) {
    throw ConflictError("payout.pin_changed", "Your withdrawal PIN changed. Enter it again and retry.");
  }
}

/** Set an individual user PIN. Changing an existing PIN requires the old PIN. */
export async function saveWithdrawalPin(actor: Actor, pin: string, currentPin: string | null, requestId: string): Promise<void> {
  validatePin(pin);
  const [existing] = await db()<{ updated_at: Date }[]>`
    select updated_at from finance.withdrawal_pins where user_id = ${actor.userId}`;
  const verifiedAt = existing
    ? await verifyWithdrawalPinForAction(actor, currentPin ?? "", requestId)
    : null;
  const salt = randomBytes(16);
  const digest = hashPin(pin, salt);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    if (verifiedAt) await assertWithdrawalPinUnchanged(tx, actor.userId, verifiedAt);
    if (existing) {
      await tx`
        update finance.withdrawal_pins
        set pin_hash = ${digest}, pin_salt = ${salt}, failed_attempts = 0, locked_until = null, updated_at = now()
        where user_id = ${actor.userId}`;
    } else {
      const inserted = await tx`
        insert into finance.withdrawal_pins (user_id, pin_hash, pin_salt)
        values (${actor.userId}, ${digest}, ${salt})
        on conflict (user_id) do nothing returning user_id`;
      if (inserted.length === 0) throw ConflictError("payout.pin_already_set", "A withdrawal PIN was just created. Refresh the page and try changing it.");
    }
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: null, action: "security.withdrawal_pin_set",
      resourceType: "withdrawal_pin", resourceId: actor.userId,
    });
  });
}
