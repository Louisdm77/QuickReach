import "server-only";
import { randomUUID } from "node:crypto";
import { type Actor, authorize } from "@/modules/access";
import { coreEnv } from "@/platform/config/env";
import { db, type Sql, type Tx, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { type CurrencyCode, type MoneyDto, parseMajor, toDto } from "@/platform/money";
import { createSignedUpload, storedObject } from "@/platform/storage";
import { checkHours, hoursSummary, isOpenAt, nextOpening, type ShopHours } from "./hours";
import type { ProductInput } from "./validation";

/**
 * Products businesses sell to customers. Each product has a main price (its
 * "Default" variant in the catalogue tables) and can have extra choices with
 * their own price, such as "Large, 3500" (more variants). Plus an optional
 * photo in the public product-images bucket.
 */
export const PRODUCT_IMAGES_BUCKET = "product-images";
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

export const productImageUrl = (path: string | null): string | null =>
  path ? `${coreEnv().SUPABASE_URL}/storage/v1/object/public/${PRODUCT_IMAGES_BUCKET}/${path}` : null;

/** An extra choice for a product, with its own price. */
export type ProductOption = { variantId: string; name: string; price: MoneyDto };

export type Product = {
  id: string;
  /** The main price's variant (shown as "Regular" when there are options). */
  variantId: string;
  name: string;
  description: string | null;
  price: MoneyDto;
  sizeClass: string;
  active: boolean;
  /** Shown to customers but can't be ordered until the business marks it back in stock. */
  soldOut: boolean;
  imageUrl: string | null;
  options: ProductOption[];
};

type ProductRow = { id: string; variant_id: string; name: string; description: string | null; price: bigint; currency: string; size_class: string; status: string; sold_out: boolean; image: string | null };

const toProduct = (r: ProductRow, options: ProductOption[] = []): Product => ({
  id: r.id,
  variantId: r.variant_id,
  name: r.name,
  description: r.description,
  price: toDto({ amountMinor: r.price, currency: r.currency as CurrencyCode }),
  sizeClass: r.size_class,
  active: r.status === "active",
  soldOut: r.sold_out,
  imageUrl: productImageUrl(r.image),
  options,
});

/** The extra choices of these products, in one query, cheapest first. */
async function optionsFor(productIds: string[]): Promise<Map<string, ProductOption[]>> {
  const map = new Map<string, ProductOption[]>();
  if (productIds.length === 0) return map;
  const rows = await db()<{ product_id: string; id: string; name: string; price: bigint; currency: string }[]>`
    select product_id, id, name, price_minor as price, currency from catalog.product_variants
    where product_id = any(${productIds}::uuid[]) and is_active and name <> 'Default'
    order by price_minor, name`;
  for (const r of rows) {
    const list = map.get(r.product_id) ?? [];
    list.push({ variantId: r.id, name: r.name, price: toDto({ amountMinor: r.price, currency: r.currency as CurrencyCode }) });
    map.set(r.product_id, list);
  }
  return map;
}

async function orgCurrency(organizationId: string): Promise<CurrencyCode> {
  const [row] = await db()<{ currency: string }[]>`
    select co.currency_code as currency from org.organizations o join geo.countries co on co.code = o.country_code where o.id = ${organizationId}`;
  if (!row) throw NotFoundError("organization");
  return row.currency as CurrencyCode;
}

function authorizeCatalogView(actor: Actor, organizationId: string): void {
  // The catalogue and shop hours are organization-wide. A branch-scoped member
  // may view them through one of their assigned branches, but cannot manage them.
  const membership = actor.memberships.find((m) => m.organizationId === organizationId);
  const branchId = membership?.branchIds?.[0];
  authorize(actor, "catalog.view", { organizationId, ...(branchId ? { branchId } : {}) });
}

export async function listProducts(actor: Actor, organizationId: string): Promise<Product[]> {
  authorizeCatalogView(actor, organizationId);
  const rows = await db()<ProductRow[]>`
    select p.id, v.id as variant_id, p.name, p.description, v.price_minor as price, v.currency, v.size_class, p.status, p.sold_out,
           (select i.storage_path from catalog.product_images i where i.product_id = p.id order by i.position limit 1) as image
    from catalog.products p join catalog.product_variants v on v.product_id = p.id and v.is_active and v.name = 'Default'
    where p.organization_id = ${organizationId} and p.status <> 'archived'
    order by p.status = 'active' desc, p.name`;
  const options = await optionsFor(rows.map((r) => r.id));
  return rows.map((r) => toProduct(r, options.get(r.id)));
}

/** Creates or updates a product and its price. */
export async function saveProduct(actor: Actor, organizationId: string, productId: string | null, input: Omit<ProductInput, "options"> & { options?: ProductInput["options"] }, requestId: string): Promise<{ id: string }> {
  authorize(actor, "catalog.manage", { organizationId });
  const currency = await orgCurrency(organizationId);
  const price = parseMajor(input.price, currency);
  if (price.amountMinor <= 0n) throw ValidationError("product.price_invalid", "The price must be more than zero.", [{ field: "price", issue: "Too low." }]);
  const options = (input.options ?? []).map((o) => ({ name: o.name, price: parseMajor(o.price, currency) }));
  if (options.some((o) => o.price.amountMinor <= 0n)) throw ValidationError("product.option_price", "Each option needs a price more than zero.", [{ field: "options", issue: "Too low." }]);
  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    /** Makes the product's extra choices match the list: update, add, and switch off the rest (kept for past orders). */
    const syncOptions = async (id: string) => {
      const existing = await tx<{ id: string; name: string }[]>`
        select id, name from catalog.product_variants where product_id = ${id} and organization_id = ${organizationId} and name <> 'Default'`;
      for (const o of options) {
        const same = existing.find((e) => e.name.toLowerCase() === o.name.toLowerCase());
        if (same) {
          await tx`
            update catalog.product_variants set name = ${o.name}, price_minor = ${o.price.amountMinor}, size_class = ${input.sizeClass}, is_active = true
            where id = ${same.id}`;
        } else {
          await tx`
            insert into catalog.product_variants (product_id, organization_id, sku, name, price_minor, currency, size_class)
            values (${id}, ${organizationId}, ${`P-${id.slice(-12)}-${randomUUID().slice(0, 8)}`}, ${o.name}, ${o.price.amountMinor}, ${currency}, ${input.sizeClass})`;
        }
      }
      const keep = options.map((o) => o.name.toLowerCase());
      const off = existing.filter((e) => !keep.includes(e.name.toLowerCase())).map((e) => e.id);
      if (off.length > 0) await tx`update catalog.product_variants set is_active = false where id = any(${off}::uuid[])`;
    };
    const status = input.active ? "active" : "draft";
    if (productId) {
      const [p] = await tx<{ id: string }[]>`
        update catalog.products set name = ${input.name}, description = ${input.description}, status = ${status}
        where id = ${productId} and organization_id = ${organizationId} and status <> 'archived' returning id`;
      if (!p) throw NotFoundError("product");
      await tx`
        update catalog.product_variants set price_minor = ${price.amountMinor}, size_class = ${input.sizeClass}
        where product_id = ${productId} and organization_id = ${organizationId} and is_active and name = 'Default'`;
      await syncOptions(productId);
      await recordAudit(tx, { actorId: actor.userId, organizationId, action: "product.updated", resourceType: "product", resourceId: productId, after: { name: input.name, priceMinor: price.amountMinor.toString(), status, options: options.map((o) => `${o.name} ${o.price.amountMinor}`) } });
      return { id: productId };
    }
    const [count] = await tx<{ n: number }[]>`select count(*)::int as n from catalog.products where organization_id = ${organizationId} and status <> 'archived'`;
    if ((count?.n ?? 0) >= 500) throw ConflictError("product.limit", "You can list up to 500 products. Contact Dehlivar for more.");
    const [vendor] = await tx<{ id: string }[]>`select id from org.vendors where organization_id = ${organizationId}`;
    if (!vendor) throw NotFoundError("vendor");
    const [p] = await tx<{ id: string }[]>`
      insert into catalog.products (organization_id, vendor_id, name, description, status)
      values (${organizationId}, ${vendor.id}, ${input.name}, ${input.description}, ${status}) returning id`;
    await tx`
      insert into catalog.product_variants (product_id, organization_id, sku, name, price_minor, currency, size_class)
      values (${p!.id}, ${organizationId}, ${`P-${p!.id.slice(-12)}`}, 'Default', ${price.amountMinor}, ${currency}, ${input.sizeClass})`;
    await syncOptions(p!.id);
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "product.created", resourceType: "product", resourceId: p!.id, after: { name: input.name, priceMinor: price.amountMinor.toString() } });
    return { id: p!.id };
  });
}

export async function archiveProduct(actor: Actor, organizationId: string, productId: string, requestId: string): Promise<void> {
  authorize(actor, "catalog.manage", { organizationId });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [p] = await tx`update catalog.products set status = 'archived' where id = ${productId} and organization_id = ${organizationId} returning id`;
    if (!p) throw NotFoundError("product");
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "product.archived", resourceType: "product", resourceId: productId });
  });
}

/** Mark a product sold out (customers still see it but can't order it) or back in stock. */
export async function setProductSoldOut(actor: Actor, organizationId: string, productId: string, soldOut: boolean, requestId: string): Promise<void> {
  authorize(actor, "catalog.manage", { organizationId });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [p] = await tx`
      update catalog.products set sold_out = ${soldOut}
      where id = ${productId} and organization_id = ${organizationId} and status <> 'archived' returning id`;
    if (!p) throw NotFoundError("product");
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: soldOut ? "product.sold_out" : "product.back_in_stock", resourceType: "product", resourceId: productId });
  });
}

// ------------------------------------------------------------ opening hours

/**
 * The opening hours of these shops, in one query. The caller passes the
 * connection to use: inside a transaction that must be the transaction itself.
 */
export async function readHours(sql: Sql | Tx, organizationIds: string[]): Promise<Map<string, ShopHours>> {
  const map = new Map<string, ShopHours>();
  if (organizationIds.length === 0) return map;
  const rows = await sql<{ organization_id: string; weekday: number; opens: string; closes: string }[]>`
    select organization_id, weekday, to_char(opens_at, 'HH24:MI') as opens, to_char(closes_at, 'HH24:MI') as closes
    from org.shop_hours where organization_id = any(${organizationIds}::uuid[]) order by weekday`;
  for (const r of rows) map.set(r.organization_id, [...(map.get(r.organization_id) ?? []), { weekday: r.weekday, opens: r.opens, closes: r.closes }]);
  return map;
}

/** The business's own hours, for its Products tab. */
export async function getShopHours(actor: Actor, organizationId: string): Promise<ShopHours> {
  authorizeCatalogView(actor, organizationId);
  return (await readHours(db(), [organizationId])).get(organizationId) ?? [];
}

/**
 * Replaces the shop's opening hours. The hours decide when customers can
 * order; saving them also lists the shop for customers (there's no separate
 * open/close switch).
 */
export async function saveShopHours(actor: Actor, organizationId: string, hours: ShopHours, requestId: string): Promise<void> {
  authorize(actor, "catalog.manage", { organizationId });
  const check = checkHours(hours);
  if (!check.ok) throw ValidationError("shop.hours_invalid", check.error, [{ field: "hours", issue: check.error }]);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    await tx`delete from org.shop_hours where organization_id = ${organizationId}`;
    for (const h of hours) {
      await tx`
        insert into org.shop_hours (organization_id, weekday, opens_at, closes_at)
        values (${organizationId}, ${h.weekday}, ${h.opens}::time, ${h.closes}::time)`;
    }
    await tx`update org.vendors set sells_on_marketplace = true where organization_id = ${organizationId}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "shop.hours_saved", resourceType: "organization", resourceId: organizationId, after: { hours: hoursSummary(hours) } });
  });
}

/** Whether this branch offers printed gift messages. */
export async function getGiftNotesEnabled(actor: Actor, organizationId: string, branchId: string): Promise<boolean> {
  const membership = actor.memberships.find((m) => m.organizationId === organizationId);
  authorize(actor, "catalog.view", { organizationId, branchId });
  if (membership?.branchIds !== null && membership?.branchIds && !membership.branchIds.includes(branchId)) throw NotFoundError("branch");
  const [row] = await db()<{ enabled: boolean }[]>`
    select supports_gift_notes as enabled from org.vendor_branches
    where organization_id = ${organizationId} and id = ${branchId} and is_active`;
  if (!row) throw NotFoundError("branch");
  return row.enabled;
}

/** Toggle printed gift messages for one branch only. */
export async function setGiftNotesEnabled(actor: Actor, organizationId: string, branchId: string, enabled: boolean, requestId: string): Promise<void> {
  const membership = actor.memberships.find((m) => m.organizationId === organizationId);
  if (!membership || !["owner", "manager", "branch_manager"].includes(membership.role) || (membership.branchIds !== null && !membership.branchIds.includes(branchId))) throw NotFoundError("branch");
  authorize(actor, "branches.view", { organizationId, branchId });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [branch] = await tx<{ id: string }[]>`
      update org.vendor_branches set supports_gift_notes = ${enabled}
      where organization_id = ${organizationId} and id = ${branchId} and is_active returning id`;
    if (!branch) throw NotFoundError("branch");
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "branch.gift_notes_updated", resourceType: "branch", resourceId: branchId, after: { supportsGiftNotes: enabled } });
  });
}

/** Step 1 of a photo upload: a one-time link into the business's folder. */
export async function startProductImageUpload(actor: Actor, organizationId: string, productId: string, mimeType: string, size: number): Promise<{ uploadUrl: string; path: string }> {
  authorize(actor, "catalog.manage", { organizationId });
  const ext = IMAGE_TYPES[mimeType];
  if (!ext) throw ValidationError("product.image_type", "Use a JPG, PNG or WebP photo.");
  if (!Number.isFinite(size) || size <= 0 || size > MAX_IMAGE_BYTES) throw ValidationError("product.image_size", "That photo is too big. The limit is 3 MB.");
  const [p] = await db()`select 1 from catalog.products where id = ${productId} and organization_id = ${organizationId}`;
  if (!p) throw NotFoundError("product");
  const path = `${organizationId}/${productId}-${randomUUID()}.${ext}`;
  return { ...(await createSignedUpload(PRODUCT_IMAGES_BUCKET, path)), path };
}

/** Step 2: attach the uploaded photo once it is really in storage. */
export async function finishProductImageUpload(actor: Actor, organizationId: string, productId: string, path: string, requestId: string): Promise<void> {
  authorize(actor, "catalog.manage", { organizationId });
  if (!new RegExp(`^${organizationId}/${productId}-[0-9a-f-]{36}\\.(jpg|png|webp)$`).test(path)) throw ValidationError("product.image_path", "That upload doesn't belong to this product.");
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const object = await storedObject(tx, PRODUCT_IMAGES_BUCKET, path);
    if (!object) throw ConflictError("product.image_missing", "The upload didn't finish. Please try again.");
    if (!IMAGE_TYPES[object.mimeType] || object.size > MAX_IMAGE_BYTES) throw ValidationError("product.image_type", "Use a JPG, PNG or WebP photo under 3 MB.");
    await tx`delete from catalog.product_images where product_id = ${productId} and organization_id = ${organizationId}`;
    await tx`insert into catalog.product_images (product_id, organization_id, storage_path, position) values (${productId}, ${organizationId}, ${path}, 0)`;
  });
}

// --------------------------------------------------------------- storefront

export type ShopSummary = {
  id: string;
  /** Open right now, going by its opening hours. */
  openNow: boolean;
  /** For a closed shop: "tomorrow at 8:00am". */
  opensNext: string | null;
  slug: string; name: string; kind: string; area: string | null; city: string; cityId: string; productCount: number; imageUrl: string | null; distanceKm: number | null };

/** A page of verified marketplace stores. */
export type ShopDirectory = {
  shops: ShopSummary[];
  total: number;
  page: number;
  pageSize: number;
};

/**
 * Verified marketplace stores, paginated and optionally ordered by distance
 * from the customer's saved pin. Search is backed by trigram indexes added
 * with the marketplace discovery migration.
 */
export async function listShops(
  cityId: string | null,
  search: string | null,
  options: { page?: number; latitude?: number; longitude?: number } = {},
): Promise<ShopDirectory> {
  const sql = db();
  const q = search?.trim() ? `%${search.trim().slice(0, 60)}%` : null;
  const hasLocation =
    Number.isFinite(options.latitude) &&
    Number.isFinite(options.longitude) &&
    Math.abs(options.latitude!) <= 90 &&
    Math.abs(options.longitude!) <= 180;
  const latitude = hasLocation ? options.latitude! : null;
  const longitude = hasLocation ? options.longitude! : null;
  const pageSize = 24;
  const requestedPage = Number.isInteger(options.page) ? Math.max(1, Math.min(options.page!, 5000)) : 1;

  const [count] = await sql<{ total: number }[]>`
    select count(*)::int as total
    from org.organizations o
    join org.vendors v on v.organization_id = o.id and v.sells_on_marketplace
    join org.vendor_types t on t.code = v.vendor_type_code
    join lateral (
      select vb.id, vb.address_id, vb.city_id
      from org.vendor_branches vb
      where vb.organization_id = o.id and vb.is_active
        and (${cityId}::uuid is null or vb.city_id = ${cityId}::uuid)
      order by vb.created_at
      limit 1
    ) b on true
    join geo.addresses a on a.id = b.address_id
    join geo.cities c on c.id = b.city_id and c.status in ('pilot', 'live')
    where o.status = 'active'
      and (${cityId}::uuid is null or c.id = ${cityId}::uuid)
      and (${q}::text is null or o.display_name ilike ${q} or t.name ilike ${q}
           or (coalesce(a.area, '') || ' ' || a.line1) ilike ${q}
           or exists (
             select 1 from catalog.products p
             where p.organization_id = o.id and p.status = 'active' and p.name ilike ${q}
           ))
      and exists (select 1 from catalog.products p where p.organization_id = o.id and p.status = 'active')`;
  const total = count?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, pageCount);
  const offset = (page - 1) * pageSize;

  const rows = await sql<{
    id: string; slug: string; name: string; kind: string; area: string | null;
    city: string; city_id: string; n: number; image: string | null; open_now: boolean; distance_m: number | null;
  }[]>`
    select o.id, o.slug::text as slug, o.display_name as name, t.name as kind, a.area, c.name as city, c.id as city_id,
           (select count(*)::int from catalog.products p where p.organization_id = o.id and p.status = 'active') as n,
           (select i.storage_path from catalog.product_images i join catalog.products p on p.id = i.product_id
             where p.organization_id = o.id and p.status = 'active' order by p.created_at limit 1) as image,
           exists (
             select 1 from org.shop_hours h
             where h.organization_id = o.id
               and h.weekday = extract(dow from timezone('Africa/Lagos', now()))::int
               and timezone('Africa/Lagos', now())::time >= h.opens_at
               and timezone('Africa/Lagos', now())::time < h.closes_at
           ) as open_now,
           case when ${hasLocation}
             then extensions.st_distance(
               b.point::extensions.geography,
               extensions.st_setsrid(extensions.st_makepoint(${longitude}, ${latitude}), 4326)::extensions.geography
             )
             else null
           end as distance_m
    from org.organizations o
    join org.vendors v on v.organization_id = o.id and v.sells_on_marketplace
    join org.vendor_types t on t.code = v.vendor_type_code
    join lateral (
      select vb.*
      from org.vendor_branches vb
      where vb.organization_id = o.id and vb.is_active
        and (${cityId}::uuid is null or vb.city_id = ${cityId}::uuid)
      order by
        case when ${hasLocation}
          then extensions.st_distance(
            vb.point::extensions.geography,
            extensions.st_setsrid(extensions.st_makepoint(${longitude}, ${latitude}), 4326)::extensions.geography
          )
          else null
        end nulls last,
        vb.created_at
      limit 1
    ) b on true
    join geo.addresses a on a.id = b.address_id
    join geo.cities c on c.id = b.city_id and c.status in ('pilot', 'live')
    where o.status = 'active'
      and (${cityId}::uuid is null or c.id = ${cityId}::uuid)
      and (${q}::text is null or o.display_name ilike ${q} or t.name ilike ${q}
           or (coalesce(a.area, '') || ' ' || a.line1) ilike ${q}
           or exists (
             select 1 from catalog.products p
             where p.organization_id = o.id and p.status = 'active' and p.name ilike ${q}
           ))
      and exists (select 1 from catalog.products p where p.organization_id = o.id and p.status = 'active')
    order by open_now desc, distance_m nulls last, o.display_name, o.id
    limit ${pageSize} offset ${offset}`;
  const hours = await readHours(sql, rows.map((r) => r.id));
  const now = new Date();
  const shops = rows.map((r) => {
    const h = hours.get(r.id) ?? [];
    return {
      id: r.id, slug: r.slug, name: r.name, kind: r.kind, area: r.area, city: r.city, cityId: r.city_id,
      productCount: r.n, imageUrl: productImageUrl(r.image),
      openNow: r.open_now, opensNext: nextOpening(h, now),
      distanceKm: r.distance_m === null ? null : Math.round((r.distance_m / 1000) * 10) / 10,
    };
  });
  return { shops, total, page, pageSize };
}

export type Shop = {
  id: string;
  slug: string;
  name: string;
  kind: string;
  branchId: string;
  area: string | null;
  city: string;
  cityId: string;
  /** Where the rider collects from (shown on the checkout map). */
  pickup: { latitude: number; longitude: number };
  /** Listed for customers (verified business, selling, city open). */
  open: boolean;
  /** Taking orders right now, going by its opening hours. */
  openNow: boolean;
  opensNext: string | null;
  /** "Mon to Sat, 8:00am to 8:00pm". */
  hoursText: string;
  /** Open branches the customer can order from (a choice is needed when there's more than one). */
  branches: { id: string; name: string; area: string | null; line1: string; landmark: string | null; latitude: number; longitude: number; supportsGiftNotes: boolean }[];
  products: Product[];
};

export async function getShop(slug: string): Promise<Shop | null> {
  const sql = db();
  const [o] = await sql<{ id: string; slug: string; name: string; kind: string; branch_id: string; area: string | null; city: string; city_id: string; lat: number; lng: number; open: boolean }[]>`
    select o.id, o.slug::text as slug, o.display_name as name, t.name as kind, b.id as branch_id, a.area, c.name as city, c.id as city_id,
           extensions.st_y(b.point) as lat, extensions.st_x(b.point) as lng,
           (v.sells_on_marketplace and o.status = 'active' and c.status in ('pilot', 'live')) as open
    from org.organizations o
    join org.vendors v on v.organization_id = o.id
    join org.vendor_types t on t.code = v.vendor_type_code
    join lateral (select * from org.vendor_branches b where b.organization_id = o.id and b.is_active order by b.created_at limit 1) b on true
    join geo.addresses a on a.id = b.address_id
    join geo.cities c on c.id = b.city_id
    where o.slug = ${slug}`;
  if (!o) return null;
  const products = await sql<ProductRow[]>`
    select p.id, v.id as variant_id, p.name, p.description, v.price_minor as price, v.currency, v.size_class, p.status, p.sold_out,
           (select i.storage_path from catalog.product_images i where i.product_id = p.id order by i.position limit 1) as image
    from catalog.products p join catalog.product_variants v on v.product_id = p.id and v.is_active and v.name = 'Default'
    where p.organization_id = ${o.id} and p.status = 'active'
    order by p.sold_out, p.name`;
  const options = await optionsFor(products.map((r) => r.id));
  const hours = (await readHours(sql, [o.id])).get(o.id) ?? [];
  const branches = await sql<Shop["branches"]>`
    select b.id, b.name, a.area, a.line1, a.landmark, b.supports_gift_notes as "supportsGiftNotes", extensions.st_y(b.point) as latitude, extensions.st_x(b.point) as longitude
    from org.vendor_branches b join geo.addresses a on a.id = b.address_id
    where b.organization_id = ${o.id} and b.is_active order by b.created_at`;
  const now = new Date();
  return {
    id: o.id,
    slug: o.slug,
    name: o.name,
    kind: o.kind,
    branchId: o.branch_id,
    area: o.area,
    city: o.city,
    cityId: o.city_id,
    pickup: { latitude: o.lat, longitude: o.lng },
    open: o.open,
    openNow: o.open && isOpenAt(hours, now),
    opensNext: nextOpening(hours, now),
    hoursText: hoursSummary(hours),
    branches: [...branches],
    products: products.map((r) => toProduct(r, options.get(r.id))),
  };
}
