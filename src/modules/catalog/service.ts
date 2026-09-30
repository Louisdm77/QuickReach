import "server-only";
import { randomUUID } from "node:crypto";
import { type Actor, authorize } from "@/modules/access";
import { coreEnv } from "@/platform/config/env";
import { db, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { type CurrencyCode, type MoneyDto, parseMajor, toDto } from "@/platform/money";
import { createSignedUpload, storedObject } from "@/platform/storage";
import type { ProductInput } from "./validation";

/**
 * Products businesses sell to customers. Each product has a main price (the
 * "Default" variant in the catalogue tables) and optional options such as
 * sizes or flavours, each with its own price (more variants). A product can
 * be marked sold out, and a shop can set opening hours.
 */
export const PRODUCT_IMAGES_BUCKET = "product-images";
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

export const productImageUrl = (path: string | null): string | null =>
  path ? `${coreEnv().SUPABASE_URL}/storage/v1/object/public/${PRODUCT_IMAGES_BUCKET}/${path}` : null;

export type ProductOption = { variantId: string; name: string; price: MoneyDto };

export type Product = {
  id: string;
  variantId: string;
  name: string;
  description: string | null;
  price: MoneyDto;
  sizeClass: string;
  active: boolean;
  soldOut: boolean;
  imageUrl: string | null;
  /** Other choices with their own price (for example "Large"). The main price is the first choice. */
  options: ProductOption[];
};

type ProductRow = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  sold_out: boolean;
  image: string | null;
  variants: { id: string; name: string; price: string; currency: string; size_class: string }[];
};

const PRODUCT_SELECT = (sql: ReturnType<typeof db>) => sql`
  select p.id, p.name, p.description, p.status, p.sold_out,
         (select i.storage_path from catalog.product_images i where i.product_id = p.id order by i.position limit 1) as image,
         (select coalesce(json_agg(json_build_object('id', v.id, 'name', v.name, 'price', v.price_minor::text, 'currency', v.currency, 'size_class', v.size_class)
                                   order by v.name <> 'Default', v.price_minor, v.name), '[]')
          from catalog.product_variants v where v.product_id = p.id and v.is_active) as variants
  from catalog.products p`;

function toProduct(r: ProductRow): Product | null {
  const main = r.variants[0];
  if (!main) return null;
  const dto = (v: { price: string; currency: string }) => toDto({ amountMinor: BigInt(v.price), currency: v.currency as CurrencyCode });
  return {
    id: r.id,
    variantId: main.id,
    name: r.name,
    description: r.description,
    price: dto(main),
    sizeClass: main.size_class,
    active: r.status === "active",
    soldOut: r.sold_out,
    imageUrl: productImageUrl(r.image),
    options: r.variants.slice(1).map((v) => ({ variantId: v.id, name: v.name, price: dto(v) })),
  };
}

const MAX_OPTIONS = 10;

/** "Large, 2500" lines typed by the business, checked and turned into options (price in minor units). */
export function parseOptions(text: string, currency: CurrencyCode): { name: string; priceMinor: bigint }[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > MAX_OPTIONS) throw ValidationError("product.options_many", `Up to ${MAX_OPTIONS} options.`, [{ field: "options", issue: "Too many." }]);
  const seen = new Set<string>();
  return lines.map((line) => {
    const m = line.match(/^(.{1,40}?)\s*[,:-]\s*₦?\s*([\d,]+(?:\.\d{1,2})?)$/);
    if (!m) throw ValidationError("product.options_format", `Write each option as "name, price", for example "Large, 3000". This line isn't right: "${line.slice(0, 40)}"`, [{ field: "options", issue: "Check the format." }]);
    const name = m[1]!.trim().replace(/\s+/g, " ");
    if (name.toLowerCase() === "default") throw ValidationError("product.options_name", 'Give the option a real name, like "Large".', [{ field: "options", issue: "Name." }]);
    if (seen.has(name.toLowerCase())) throw ValidationError("product.options_repeat", `"${name}" is listed twice.`, [{ field: "options", issue: "Repeated." }]);
    seen.add(name.toLowerCase());
    const price = parseMajor(m[2]!.replace(/,/g, ""), currency);
    if (price.amountMinor <= 0n) throw ValidationError("product.options_price", `Give "${name}" a price above zero.`, [{ field: "options", issue: "Price." }]);
    return { name, priceMinor: price.amountMinor };
  });
}

async function orgCurrency(organizationId: string): Promise<CurrencyCode> {
  const [row] = await db()<{ currency: string }[]>`
    select co.currency_code as currency from org.organizations o join geo.countries co on co.code = o.country_code where o.id = ${organizationId}`;
  if (!row) throw NotFoundError("organization");
  return row.currency as CurrencyCode;
}

export async function listProducts(actor: Actor, organizationId: string): Promise<Product[]> {
  authorize(actor, "catalog.view", { organizationId });
  const sql = db();
  const rows = await sql<ProductRow[]>`
    ${PRODUCT_SELECT(sql)}
    where p.organization_id = ${organizationId} and p.status <> 'archived'
    order by p.status = 'active' desc, p.name`;
  return rows.map(toProduct).filter((p): p is Product => p !== null);
}

/** Creates or updates a product and its price. */
export async function saveProduct(actor: Actor, organizationId: string, productId: string | null, input: ProductInput, requestId: string): Promise<{ id: string }> {
  authorize(actor, "catalog.manage", { organizationId });
  const currency = await orgCurrency(organizationId);
  const price = parseMajor(input.price, currency);
  if (price.amountMinor <= 0n) throw ValidationError("product.price_invalid", "The price must be more than zero.", [{ field: "price", issue: "Too low." }]);
  const options = parseOptions(input.options ?? "", currency);
  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const status = input.active ? "active" : "draft";
    const syncOptions = async (productId: string) => {
      const existing = await tx<{ id: string; name: string }[]>`
        select id, name from catalog.product_variants where product_id = ${productId} and organization_id = ${organizationId} and name <> 'Default'`;
      for (const o of options) {
        const found = existing.find((e) => e.name.toLowerCase() === o.name.toLowerCase());
        if (found) {
          await tx`update catalog.product_variants set name = ${o.name}, price_minor = ${o.priceMinor}, size_class = ${input.sizeClass}, is_active = true where id = ${found.id}`;
        } else {
          await tx`
            insert into catalog.product_variants (product_id, organization_id, sku, name, price_minor, currency, size_class)
            values (${productId}, ${organizationId}, ${`P-${productId.slice(-12)}-${randomUUID().slice(0, 8)}`}, ${o.name}, ${o.priceMinor}, ${currency}, ${input.sizeClass})`;
        }
      }
      const keep = options.map((o) => o.name.toLowerCase());
      const drop = existing.filter((e) => !keep.includes(e.name.toLowerCase())).map((e) => e.id);
      if (drop.length) await tx`update catalog.product_variants set is_active = false where id = any(${drop}::uuid[])`;
    };
    if (productId) {
      const [p] = await tx<{ id: string }[]>`
        update catalog.products set name = ${input.name}, description = ${input.description}, status = ${status}, sold_out = ${input.soldOut ?? false}
        where id = ${productId} and organization_id = ${organizationId} and status <> 'archived' returning id`;
      if (!p) throw NotFoundError("product");
      await tx`
        update catalog.product_variants set price_minor = ${price.amountMinor}, size_class = ${input.sizeClass}
        where product_id = ${productId} and organization_id = ${organizationId} and name = 'Default'`;
      await syncOptions(productId);
      await recordAudit(tx, { actorId: actor.userId, organizationId, action: "product.updated", resourceType: "product", resourceId: productId, after: { name: input.name, priceMinor: price.amountMinor.toString(), status } });
      return { id: productId };
    }
    const [count] = await tx<{ n: number }[]>`select count(*)::int as n from catalog.products where organization_id = ${organizationId} and status <> 'archived'`;
    if ((count?.n ?? 0) >= 500) throw ConflictError("product.limit", "You can list up to 500 products. Contact QuickReach for more.");
    const [vendor] = await tx<{ id: string }[]>`select id from org.vendors where organization_id = ${organizationId}`;
    if (!vendor) throw NotFoundError("vendor");
    const [p] = await tx<{ id: string }[]>`
      insert into catalog.products (organization_id, vendor_id, name, description, status, sold_out)
      values (${organizationId}, ${vendor.id}, ${input.name}, ${input.description}, ${status}, ${input.soldOut ?? false}) returning id`;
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

/** Show or hide the shop to customers. */
export async function setShopOpen(actor: Actor, organizationId: string, open: boolean, requestId: string): Promise<void> {
  authorize(actor, "catalog.manage", { organizationId });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    await tx`update org.vendors set sells_on_marketplace = ${open} where organization_id = ${organizationId}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: open ? "shop.opened" : "shop.closed", resourceType: "organization", resourceId: organizationId });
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

export type ShopSummary = { id: string; slug: string; name: string; kind: string; area: string | null; city: string; cityId: string; productCount: number; imageUrl: string | null; openNow: boolean; opensNext: string | null };

/** Verified businesses with an open shop and at least one product, in cities taking deliveries. */
export async function listShops(cityId: string | null, search: string | null): Promise<ShopSummary[]> {
  const sql = db();
  const q = search?.trim() ? `%${search.trim().slice(0, 60)}%` : null;
  const rows = await sql<{ id: string; slug: string; name: string; kind: string; area: string | null; city: string; city_id: string; n: number; image: string | null }[]>`
    select o.id, o.slug::text as slug, o.display_name as name, t.name as kind, a.area, c.name as city, c.id as city_id,
           (select count(*)::int from catalog.products p where p.organization_id = o.id and p.status = 'active') as n,
           (select i.storage_path from catalog.product_images i join catalog.products p on p.id = i.product_id
             where p.organization_id = o.id and p.status = 'active' order by p.created_at limit 1) as image
    from org.organizations o
    join org.vendors v on v.organization_id = o.id and v.sells_on_marketplace
    join org.vendor_types t on t.code = v.vendor_type_code
    join lateral (select * from org.vendor_branches b where b.organization_id = o.id and b.is_active order by b.created_at limit 1) b on true
    join geo.addresses a on a.id = b.address_id
    join geo.cities c on c.id = b.city_id and c.status in ('pilot', 'live')
    where o.status = 'active'
      and (${cityId}::uuid is null or c.id = ${cityId}::uuid)
      and (${q}::text is null or o.display_name ilike ${q} or t.name ilike ${q}
           or exists (select 1 from catalog.products p where p.organization_id = o.id and p.status = 'active' and p.name ilike ${q}))
      and exists (select 1 from catalog.products p where p.organization_id = o.id and p.status = 'active')
    order by o.display_name
    limit 100`;
  const hourRows = rows.length
    ? await sql<{ id: string; weekday: number; opens: string; closes: string }[]>`
        select organization_id as id, weekday, to_char(opens_at, 'HH24:MI') as opens, to_char(closes_at, 'HH24:MI') as closes
        from org.shop_hours where organization_id = any(${rows.map((r) => r.id)}::uuid[])`
    : [];
  const now = new Date();
  const shops = rows.map((r) => {
    const hours = hourRows.filter((h) => h.id === r.id).map(({ weekday, opens, closes }) => ({ weekday, opens, closes }));
    return {
      id: r.id, slug: r.slug, name: r.name, kind: r.kind, area: r.area, city: r.city, cityId: r.city_id, productCount: r.n, imageUrl: productImageUrl(r.image),
      openNow: isOpenAt(hours, now), opensNext: nextOpening(hours, now),
    };
  });
  // Open shops first.
  return shops.sort((a, b) => Number(b.openNow) - Number(a.openNow));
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
  open: boolean;
  /** Opening hours (empty = no set hours), whether it's open right now, and when it opens next. */
  hours: ShopHours;
  openNow: boolean;
  opensNext: string | null;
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
    ${PRODUCT_SELECT(sql)}
    where p.organization_id = ${o.id} and p.status = 'active'
    order by p.sold_out, p.name`;
  const hours = await getShopHours(o.id);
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
    hours,
    openNow: o.open && isOpenAt(hours, new Date()),
    opensNext: nextOpening(hours, new Date()),
    products: products.map(toProduct).filter((p): p is Product => p !== null),
  };
}

// ------------------------------------------------------------- opening hours

/** One entry per open day (0 = Sunday), times as "HH:MM" in Lagos time. No entries = no set hours. */
export type ShopHours = { weekday: number; opens: string; closes: string }[];
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export async function getShopHours(organizationId: string): Promise<ShopHours> {
  const rows = await db()<{ weekday: number; opens: string; closes: string }[]>`
    select weekday, to_char(opens_at, 'HH24:MI') as opens, to_char(closes_at, 'HH24:MI') as closes
    from org.shop_hours where organization_id = ${organizationId} order by weekday`;
  return [...rows];
}

function lagosNow(now: Date): { weekday: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { weekday, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Open at this moment, going by the hours (a shop with no set hours is always open). */
export function isOpenAt(hours: ShopHours, now: Date): boolean {
  if (hours.length === 0) return true;
  const { weekday, minutes } = lagosNow(now);
  const today = hours.find((h) => h.weekday === weekday);
  return Boolean(today && minutes >= toMinutes(today.opens) && minutes < toMinutes(today.closes));
}

/** "today at 08:00" / "Monday at 09:00", or null if there are no hours or it's open now. */
export function nextOpening(hours: ShopHours, now: Date): string | null {
  if (hours.length === 0 || isOpenAt(hours, now)) return null;
  const { weekday, minutes } = lagosNow(now);
  for (let i = 0; i < 7; i++) {
    const day = (weekday + i) % 7;
    const h = hours.find((x) => x.weekday === day);
    if (!h) continue;
    if (i === 0 && toMinutes(h.opens) <= minutes) continue;
    return `${i === 0 ? "today" : i === 1 ? "tomorrow" : WEEKDAYS[day]} at ${h.opens}`;
  }
  return null;
}

/** Whether a shop is open right now (for checkout). */
export async function shopOpenNow(organizationId: string): Promise<boolean> {
  return isOpenAt(await getShopHours(organizationId), new Date());
}

/** Replace the shop's opening hours. An empty list removes set hours (open whenever the shop is switched on). */
export async function saveShopHours(actor: Actor, organizationId: string, hours: ShopHours, requestId: string): Promise<void> {
  authorize(actor, "catalog.manage", { organizationId });
  for (const h of hours) {
    if (!Number.isInteger(h.weekday) || h.weekday < 0 || h.weekday > 6) throw ValidationError("hours.day", "Something went wrong with the days. Please try again.");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(h.opens) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(h.closes)) {
      throw ValidationError("hours.time", `Check the times for ${WEEKDAYS[h.weekday]}.`, [{ field: `day${h.weekday}`, issue: "Time." }]);
    }
    if (toMinutes(h.closes) <= toMinutes(h.opens)) {
      throw ValidationError("hours.order", `${WEEKDAYS[h.weekday]}: closing time must be after opening time.`, [{ field: `day${h.weekday}`, issue: "Closes before it opens." }]);
    }
  }
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    await tx`delete from org.shop_hours where organization_id = ${organizationId}`;
    for (const h of hours) {
      await tx`insert into org.shop_hours (organization_id, weekday, opens_at, closes_at) values (${organizationId}, ${h.weekday}, ${h.opens}, ${h.closes})`;
    }
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "shop.hours_updated", resourceType: "organization", resourceId: organizationId, after: { hours } });
  });
}
