import "server-only";
import type { JSONValue } from "postgres";
import { type Actor, authorize } from "@/modules/access";
import { db, type Sql, type Tx, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ValidationError } from "@/platform/errors";

/**
 * What Deliverr charges shops: a commission on the item money of each order
 * placed through the app (deliveries a business books for its own customers
 * have no commission). One rate for every shop, set by an admin. The rate in
 * force when the customer is quoted is written into that quote, so changing it
 * never touches orders already placed.
 *
 * The other thing Deliverr earns, the service fee per order, is part of each
 * city's prices (pricing: the "service_fee" rule).
 */
const KEY = "fees.shop_commission";
/** Nobody should be able to type 100% by accident. */
export const MAX_SHOP_COMMISSION_BPS = 3000;

/** The commission rate in basis points (1000 = 10%). 0 until an admin sets one. */
export async function shopCommissionBps(sql: Sql | Tx = db()): Promise<number> {
  const [row] = await sql<{ value: { bps?: unknown } }[]>`select value from platform.settings where key = ${KEY}`;
  const bps = row?.value?.bps;
  return typeof bps === "number" && Number.isInteger(bps) && bps >= 0 && bps <= MAX_SHOP_COMMISSION_BPS ? bps : 0;
}

export async function saveShopCommission(actor: Actor, bps: number, requestId: string): Promise<void> {
  authorize(actor, "platform.config.manage");
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_SHOP_COMMISSION_BPS) {
    throw ValidationError("fees.commission_invalid", `Enter a percentage from 0 to ${MAX_SHOP_COMMISSION_BPS / 100}.`, [{ field: "commission", issue: "Out of range." }]);
  }
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const before = await shopCommissionBps(tx);
    await tx`
      insert into platform.settings (key, value, updated_by) values (${KEY}, ${tx.json({ bps } as JSONValue)}, ${actor.userId})
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: null, action: "fees.shop_commission_updated", resourceType: "setting", resourceId: actor.userId,
      before: { percent: before / 100 }, after: { percent: bps / 100 },
    });
  });
}
