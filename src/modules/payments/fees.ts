import "server-only";
import type { JSONValue } from "postgres";
import { type Actor, authorize } from "@/modules/access";
import { db, type Sql, type Tx, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { NotFoundError, ValidationError } from "@/platform/errors";

/**
 * What Dehlivar charges shops: a commission on the item money of each order
 * placed through the app (deliveries a business books for its own customers
 * have no commission). One rate for every shop, set by an admin, unless a shop
 * has its own rate (a commission agreement, kept with its history). The rate in
 * force when the customer is quoted is written into that quote, so changing it
 * never touches orders already placed.
 *
 * The other thing Dehlivar earns, the service fee per order, is part of each
 * city's prices (pricing: the "service_fee" rule).
 */
const KEY = "fees.shop_commission";
/** Nobody should be able to type 100% by accident. */
export const MAX_SHOP_COMMISSION_BPS = 3000;

const validBps = (bps: unknown): bps is number => typeof bps === "number" && Number.isInteger(bps) && bps >= 0 && bps <= MAX_SHOP_COMMISSION_BPS;

/**
 * The commission rate in basis points (1000 = 10%). With a shop, that shop's
 * own rate if it has one in force, otherwise the rate for every shop
 * (0 until an admin sets one).
 */
export async function shopCommissionBps(sql: Sql | Tx = db(), organizationId?: string): Promise<number> {
  if (organizationId) {
    const [own] = await sql<{ bps: number }[]>`
      select marketplace_commission_bps as bps from finance.commission_agreements
      where organization_id = ${organizationId} and effective_from <= now() and (effective_to is null or effective_to > now())
      order by effective_from desc limit 1`;
    if (own && validBps(own.bps)) return own.bps;
  }
  const [row] = await sql<{ value: { bps?: unknown } }[]>`select value from platform.settings where key = ${KEY}`;
  const bps = row?.value?.bps;
  return validBps(bps) ? bps : 0;
}

/** A shop with its own commission rate. */
export type ShopCommission = { organizationId: string; shop: string; bps: number; since: Date; setBy: string | null };
/** A shop that sells through the app, for choosing one. */
export type CommissionShop = { organizationId: string; shop: string };

/** Shops with their own rate, and every shop that sells through the app (for the picker). */
export async function listShopCommissions(actor: Actor): Promise<{ overrides: ShopCommission[]; shops: CommissionShop[] }> {
  authorize(actor, "payments.view");
  const sql = db();
  const [overrides, shops] = await Promise.all([
    sql<{ organization_id: string; shop: string; bps: number; since: Date; set_by: string | null }[]>`
      select a.organization_id, o.display_name as shop, a.marketplace_commission_bps as bps, a.effective_from as since, u.display_name as set_by
      from finance.commission_agreements a
      join org.organizations o on o.id = a.organization_id
      left join identity.users u on u.id = a.created_by
      where a.organization_id is not null and a.effective_from <= now() and (a.effective_to is null or a.effective_to > now())
      order by o.display_name`,
    sql<{ organization_id: string; shop: string }[]>`
      select o.id as organization_id, o.display_name as shop
      from org.organizations o join org.vendors v on v.organization_id = o.id
      where v.sells_on_marketplace and o.status in ('active', 'suspended') and o.is_demo = false
      order by o.display_name limit 1000`,
  ]);
  return {
    overrides: overrides.map((r) => ({ organizationId: r.organization_id, shop: r.shop, bps: r.bps, since: r.since, setBy: r.set_by })),
    shops: shops.map((r) => ({ organizationId: r.organization_id, shop: r.shop })),
  };
}

/**
 * Gives one shop its own commission rate, or (bps null) puts it back on the
 * rate for every shop. Only orders quoted from now on use it. The old rate is
 * closed, not deleted, so the history stays. Same permission as the main rate
 * (fresh authenticator code); audited with a reason.
 */
export async function setShopCommission(actor: Actor, organizationId: string, bps: number | null, reasonInput: string, requestId: string): Promise<void> {
  authorize(actor, "platform.config.manage");
  const reason = reasonInput.trim();
  if (reason.length < 5 || reason.length > 300) throw ValidationError("fees.commission_reason", "Give a short reason (5 to 300 characters).", [{ field: "reason", issue: "Required." }]);
  if (bps !== null && !validBps(bps)) {
    throw ValidationError("fees.commission_invalid", `Enter a percentage from 0 to ${MAX_SHOP_COMMISSION_BPS / 100}.`, [{ field: "commission", issue: "Out of range." }]);
  }
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [org] = await tx<{ id: string; country: string | null }[]>`
      select o.id, (select r.country_code from org.vendor_branches b join geo.cities c on c.id = b.city_id join geo.regions r on r.id = c.region_id
                    where b.organization_id = o.id order by b.created_at limit 1) as country
      from org.organizations o join org.vendors v on v.organization_id = o.id
      where o.id = ${organizationId} and v.sells_on_marketplace for update of o`;
    if (!org || !org.country) throw NotFoundError("organization");
    const before = await shopCommissionBps(tx, org.id);
    const [current] = await tx<{ id: string; bps: number }[]>`
      select id, marketplace_commission_bps as bps from finance.commission_agreements
      where organization_id = ${org.id} and effective_from <= now() and (effective_to is null or effective_to > now())
      order by effective_from desc limit 1 for update`;
    if (!current && bps === null) return; // already on the main rate
    if (current && current.bps === bps) return; // no change
    if (current) {
      await tx`update finance.commission_agreements set effective_to = greatest(now(), effective_from + interval '1 millisecond') where id = ${current.id}`;
    }
    if (bps !== null) {
      await tx`
        insert into finance.commission_agreements (organization_id, country_code, marketplace_commission_bps, effective_from, created_by)
        values (${org.id}, ${org.country}, ${bps}, greatest(now(), (select max(effective_to) from finance.commission_agreements where organization_id = ${org.id})), ${actor.userId})`;
    }
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: org.id, action: bps === null ? "fees.shop_commission_reset" : "fees.shop_commission_set",
      resourceType: "organization", resourceId: org.id, reason,
      before: { percent: before / 100, own: current ? true : false }, after: { percent: bps === null ? null : bps / 100 },
    });
  });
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
