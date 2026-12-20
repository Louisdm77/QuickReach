import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { JSONValue } from "postgres";
import { type Actor, authorize } from "@/modules/access";
import { isOpenAt, nextOpening } from "@/modules/catalog";
import { readHours } from "@/modules/catalog/server";
import { assertCanBecome } from "@/modules/identity/server";
import { confirmChargeByReference, createOrderDelivery, paidOrStillPaying, paymentsRequired, priceOrderDelivery, sendRefundAfterCancel, UNPAID_MINUTES } from "@/modules/logistics/server";
import { businessUserIds, queuePush } from "@/modules/notifications/server";
import { cancelOpenIntents, createOrderIntent, latestOrderIntent, recordOrderFulfilled, requestFullRefund, setCheckoutUrl, shopCommissionBps } from "@/modules/payments/server";
import { coreEnv } from "@/platform/config/env";
import { db, type Tx, withTransaction } from "@/platform/db";
import { logger } from "@/platform/logging";
import { getTomTomRoadDistanceM } from "@/platform/maps/tomtom-routing";
import { emitEvent, recordAudit } from "@/platform/events";
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { canonicalJson } from "@/platform/idempotency";
import { referenceCode } from "@/platform/ids";
import { applyBasisPoints, type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";
import { initializeTransaction } from "@/platform/paystack";
import type { CheckoutInput } from "./validation";

/**
 * Customers ordering from businesses.
 *
 *   checkout (server-priced) -> pay online -> business accepts (or rejects,
 *   refund) -> business marks ready -> a rider is sent -> delivered.
 *
 * Doorly passes the full item price to the business and keeps the
 * delivery fee (shared with the rider as usual). Prices, totals and payment
 * status always come from the server.
 */
const QUOTE_MINUTES = 15;
const CHECKOUT_MINUTES = 30;
const SIZE_RANK = ["envelope", "small", "medium", "large"] as const;

// -------------------------------------------------------------- customers

/** "I want to buy": makes this account a customer account. */
export async function becomeCustomer(userId: string, requestId: string): Promise<void> {
  await withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    await assertCanBecome(tx, userId, "customer");
    await tx`insert into identity.customers (user_id) values (${userId}) on conflict (user_id) do nothing`;
  });
}

function requireCustomer(actor: Actor): string {
  if (!actor.customerId) throw new AppError("forbidden", "order.not_customer", "Sign in with a customer account to order.");
  return actor.customerId;
}

type ShopRow = { id: string; vendor_id: string; branch_id: string; currency: string; open: boolean; name: string };

async function loadShop(tx: Tx, slug: string): Promise<ShopRow> {
  const [shop] = await tx<ShopRow[]>`
    select o.id, v.id as vendor_id, b.id as branch_id, co.currency_code as currency, o.display_name as name,
           (v.sells_on_marketplace and o.status = 'active') as open
    from org.organizations o
    join org.vendors v on v.organization_id = o.id
    join geo.countries co on co.code = o.country_code
    join lateral (select * from org.vendor_branches b where b.organization_id = o.id and b.is_active order by b.created_at limit 1) b on true
    where o.slug = ${slug}`;
  if (!shop) throw NotFoundError("shop");
  if (!shop.open) throw new AppError("forbidden", "order.shop_closed", "This shop isn't taking orders right now.");
  // Opening hours, read with this same transaction (never a second connection).
  const hours = (await readHours(tx, [shop.id])).get(shop.id) ?? [];
  const now = new Date();
  if (!isOpenAt(hours, now)) {
    const next = nextOpening(hours, now);
    throw new AppError("forbidden", "order.shop_closed", `${shop.name} is closed right now.${next ? ` It opens ${next}.` : ""} You can order then.`);
  }
  return shop;
}

/**
 * The branch the customer chose to order from (read with the checkout's own
 * transaction). A shop with one open branch needs no choice; with several, the
 * customer must pick one.
 */
async function chosenBranch(tx: Tx, organizationId: string, branchId: string | null): Promise<{ id: string; name: string }> {
  const branches = await tx<{ id: string; name: string }[]>`
    select id, name from org.vendor_branches where organization_id = ${organizationId} and is_active order by created_at`;
  if (branches.length === 1) return branches[0]!;
  const picked = branches.find((b) => b.id === branchId);
  if (!picked) throw ValidationError("order.branch_required", "Choose which branch to order from.", [{ field: "branchId", issue: "Choose a branch." }]);
  return picked;
}

type PricedLine = { variantId: string; productName: string; unit: bigint; quantity: number; line: bigint; sizeClass: string };

/** Prices the basket from the database. Anything unavailable stops the order. */
async function priceItems(tx: Tx, organizationId: string, items: CheckoutInput["items"]): Promise<{ lines: PricedLine[]; subtotal: bigint; sizeClass: (typeof SIZE_RANK)[number] }> {
  const ids = [...new Set(items.map((i) => i.variantId))];
  const rows = await tx<{ id: string; name: string; price: bigint; size_class: string; sold_out: boolean }[]>`
    select v.id, case when v.name = 'Default' then p.name else p.name || ' (' || v.name || ')' end as name,
           v.price_minor as price, v.size_class, p.sold_out
    from catalog.product_variants v join catalog.products p on p.id = v.product_id
    where v.id = any(${tx.array(ids)}::uuid[]) and v.organization_id = ${organizationId} and v.is_active and p.status = 'active'`;
  if (rows.length !== ids.length) throw ConflictError("order.items_unavailable", "Some items in your cart are no longer available. Please check your cart.");
  const soldOut = rows.filter((r) => r.sold_out).map((r) => r.name);
  if (soldOut.length > 0) throw ConflictError("order.items_sold_out", `Sorry, ${soldOut.join(", ")} ${soldOut.length === 1 ? "is" : "are"} sold out. Please remove ${soldOut.length === 1 ? "it" : "them"} from your cart.`);
  const lines = items.map((i) => {
    const r = rows.find((x) => x.id === i.variantId)!;
    return { variantId: r.id, productName: r.name, unit: r.price, quantity: i.quantity, line: r.price * BigInt(i.quantity), sizeClass: r.size_class };
  });
  const biggest = Math.max(...lines.map((l) => SIZE_RANK.indexOf(l.sizeClass as (typeof SIZE_RANK)[number])), 0);
  return { lines, subtotal: lines.reduce((s, l) => s + l.line, 0n), sizeClass: SIZE_RANK[Math.min(biggest, SIZE_RANK.length - 1)]! };
}

function checkoutFingerprintFacts(customerId: string, input: CheckoutInput) {
  return {
    customerId,
    fulfillmentMethod: input.fulfillmentMethod,
    isGift: input.isGift,
    giftNote: input.isGift ? input.giftNote ?? null : null,
    shop: input.shopSlug,
    branch: input.branchId ?? null,
    items: [...input.items].sort((a, b) => a.variantId.localeCompare(b.variantId)).map((i) => `${i.variantId}x${i.quantity}`),
    lat: input.latitude.toFixed(6),
    lng: input.longitude.toFixed(6),
  };
}

function fingerprint(customerId: string, input: CheckoutInput): string {
  return createHash("sha256").update(canonicalJson(checkoutFingerprintFacts(customerId, input))).digest("hex");
}

/** Per-field one-way hashes let us diagnose quote mismatches without logging cart contents or locations. */
function fingerprintFieldHashes(customerId: string, input: CheckoutInput): Record<string, string> {
  return Object.fromEntries(
    Object.entries(checkoutFingerprintFacts(customerId, input)).map(([key, value]) => [
      key,
      createHash("sha256").update(canonicalJson(value)).digest("hex"),
    ]),
  );
}

export type OrderQuote = {
  quoteId: string;
  lines: { name: string; quantity: number; total: MoneyDto }[];
  subtotal: MoneyDto;
  delivery: MoneyDto;
  /** Doorly's own fee, shown as its own line (zero when none is set). */
  serviceFee: MoneyDto;
  total: MoneyDto;
  expiresAt: Date;
  canPay: boolean;
  /** The branch the customer chose (it makes the order and the rider collects there). */
  branchName: string;
};

export async function quoteOrder(actor: Actor, input: CheckoutInput, requestId: string): Promise<OrderQuote> {
  authorize(actor, "customer.orders.create");
  const customerId = requireCustomer(actor);

  // Resolve the same active branch selection before opening the checkout transaction.
  // This lets TomTom run without holding a database transaction open.
  const routeBranches = await db()<{
    id: string;
    latitude: number;
    longitude: number;
  }[]>`
    select b.id, extensions.st_y(b.point) as latitude, extensions.st_x(b.point) as longitude
    from org.organizations o
    join org.vendors v on v.organization_id = o.id
    join org.vendor_branches b on b.organization_id = o.id
    where o.slug = ${input.shopSlug} and b.is_active
    order by b.created_at`;
  const routeBranch = routeBranches.length === 1
    ? routeBranches[0]
    : routeBranches.find((branch) => branch.id === (input.branchId ?? null));
  let routedDistanceM: number | null = null;
  if (routeBranch && input.fulfillmentMethod !== "pickup") {
    try {
      routedDistanceM = await getTomTomRoadDistanceM(
        { latitude: routeBranch.latitude, longitude: routeBranch.longitude },
        { latitude: input.latitude, longitude: input.longitude },
      );
    } catch (error) {
      logger.warn({ module: "pricing", operation: "order_road_distance", err: error }, "TomTom Routing failed; using estimated road distance");
    }
  }

  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const shop = await loadShop(tx, input.shopSlug);
    const { lines, subtotal, sizeClass } = await priceItems(tx, shop.id, input.items);
    const branch = await chosenBranch(tx, shop.id, input.branchId ?? null);
    const [giftSupport] = await tx<{ enabled: boolean }[]>`select supports_gift_notes as enabled from org.vendor_branches where id = ${branch.id} and organization_id = ${shop.id}`;
    if (input.isGift && input.giftNote?.trim() && !giftSupport?.enabled) throw ValidationError("order.gift_notes_unavailable", "This branch does not offer printed gift messages. You can still send the order as a gift without a printed note.");
    if (routeBranch && branch.id !== routeBranch.id) {
      throw ConflictError("order.branch_changed", "The selected branch changed. Please refresh checkout and try again.");
    }
    const delivery = await priceOrderDelivery(tx, { organizationId: shop.id, branchId: branch.id, latitude: input.latitude, longitude: input.longitude, sizeClass }, routedDistanceM);
    const c = shop.currency as CurrencyCode;
    const pricedDelivery = input.fulfillmentMethod === "pickup"
      ? { ...delivery.quote, deliveryFee: money(0n, c), serviceFee: money(0n, c), total: money(0n, c), lines: [] }
      : delivery.quote;
    const deliveryTotal = pricedDelivery.total.amountMinor; // delivery fee + service fee
    const total = subtotal + deliveryTotal;
    const breakdown: JSONValue = {
      items: lines.map((l) => ({ variantId: l.variantId, name: l.productName, unitMinor: l.unit.toString(), quantity: l.quantity, lineMinor: l.line.toString() })),
      delivery: pricedDelivery.lines.map((l) => ({ kind: l.kind, label: l.label, amount_minor: l.amount.amountMinor.toString() })),
      riderShareBps: delivery.riderShareBps,
      // Doorly's commission on the items, fixed at the rate in force now (taken from the shop's money when the order is delivered).
      commissionBps: await shopCommissionBps(tx, shop.id),
      sizeClass,
      // Hashes only: never persist raw cart, recipient or coordinate data for diagnostics.
      checkoutInputHashes: fingerprintFieldHashes(customerId, input),
    };
    const [q] = await tx<{ id: string; expires_at: Date }[]>`
      insert into pricing.price_quotes
        (organization_id, customer_id, rule_set_id, purpose, currency, subtotal_minor, delivery_fee_minor, service_fee_minor, total_minor,
         distance_m, breakdown, expires_at, input_fingerprint, pickup_branch_id)
      values (${shop.id}, ${customerId}, ${delivery.ruleSetId}, 'order_checkout', ${c}, ${subtotal}, ${pricedDelivery.deliveryFee.amountMinor},
              ${pricedDelivery.serviceFee.amountMinor}, ${total}, ${delivery.distanceM}, ${tx.json(breakdown)},
              now() + make_interval(mins => ${QUOTE_MINUTES}), ${fingerprint(customerId, input)}, ${branch.id})
      returning id, expires_at`;
    return {
      quoteId: q!.id,
      lines: lines.map((l) => ({ name: l.productName, quantity: l.quantity, total: toDto(money(l.line, c)) })),
      subtotal: toDto(money(subtotal, c)),
      delivery: toDto(pricedDelivery.deliveryFee),
      serviceFee: toDto(pricedDelivery.serviceFee),
      total: toDto(money(total, c)),
      expiresAt: q!.expires_at,
      canPay: paymentsRequired(),
      branchName: branch.name,
    };
  });
}

/** Creates the order from a quote and returns Paystack's payment page. Repeating returns the same order. */
export async function placeOrder(actor: Actor, quoteId: string, input: CheckoutInput, requestId: string): Promise<{ reference: string; checkoutUrl: string | null }> {
  authorize(actor, "customer.orders.create");
  const customerId = requireCustomer(actor);
  if (!paymentsRequired()) throw new AppError("conflict", "order.payments_off", "Online payment isn't set up yet, so orders can't be placed. Please try again later.");

  const prepared = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [quote] = await tx<{ id: string; expired: boolean; consumed_at: Date | null; fingerprint: string | null; breakdown: JSONValue; subtotal: bigint; delivery_fee: bigint; service_fee: bigint; total: bigint; currency: string; branch_id: string; organization_id: string }[]>`
      select id, expires_at <= now() as expired, consumed_at, input_fingerprint as fingerprint, breakdown,
             subtotal_minor as subtotal, delivery_fee_minor as delivery_fee, service_fee_minor as service_fee, total_minor as total,
             currency, pickup_branch_id as branch_id, organization_id
      from pricing.price_quotes where id = ${quoteId} and customer_id = ${customerId} and purpose = 'order_checkout' for update`;
    if (!quote) throw NotFoundError("quote");
    if (quote.consumed_at) {
      const [existing] = await tx<{ id: string; reference: string }[]>`select id, reference from commerce.orders where price_quote_id = ${quoteId}`;
      if (existing) {
        const intent = await latestOrderIntent(tx, existing.id);
        return { kind: "existing", reference: existing.reference, url: intent?.status === "initiated" ? intent.checkout_url : null } as const;
      }
    }
    if (quote.expired) throw ConflictError("order.quote_expired", "Prices have been updated. Check your total and pay again.");
    if (quote.fingerprint !== fingerprint(customerId, input)) {
      const storedHashes = quote.breakdown && typeof quote.breakdown === "object" && !Array.isArray(quote.breakdown)
        ? (quote.breakdown as Record<string, unknown>).checkoutInputHashes
        : null;
      const currentHashes = fingerprintFieldHashes(customerId, input);
      const changedFields = storedHashes && typeof storedHashes === "object" && !Array.isArray(storedHashes)
        ? Object.keys(currentHashes).filter((key) => (storedHashes as Record<string, unknown>)[key] !== currentHashes[key])
        : ["diagnostics_unavailable_for_quote"];
      logger.warn(
        { module: "orders", operation: "quote_fingerprint_mismatch", requestId, quoteId, changedFields },
        "Checkout quote no longer matches submitted input",
      );
      throw ConflictError("order.quote_mismatch", "Your cart or delivery location changed after the quote. Please get an updated total before paying.");
    }
    const shop = await loadShop(tx, input.shopSlug);
    if (shop.id !== quote.organization_id) throw ForbiddenError("order.shop_mismatch");
    const { lines, subtotal } = await priceItems(tx, shop.id, input.items);
    if (subtotal !== quote.subtotal) throw ConflictError("order.prices_changed", "Some prices changed. Check your total and pay again.");

    let deliveryAddressId: string | null = null;
    if (input.fulfillmentMethod === "delivery") {
      const [city] = await tx<{ city_id: string }[]>`select city_id from org.vendor_branches where id = ${quote.branch_id}`;
      const [address] = await tx<{ id: string }[]>`
        insert into geo.addresses (owner_user_id, line1, area, landmark, delivery_instructions, city_id, contact_name, contact_phone_e164)
        values (${actor.userId}, ${input.line1}, ${input.area}, ${input.landmark}, ${input.instructions}, ${city!.city_id}, ${input.recipientName}, ${input.recipientPhone})
        returning id`;
      deliveryAddressId = address!.id;
      await tx`
        insert into geo.locations (address_id, point, source, accuracy_m, captured_by)
        values (${address!.id}, extensions.st_setsrid(extensions.st_makepoint(${input.longitude}, ${input.latitude}), 4326),
                ${input.accuracyM !== null ? "gps" : "map_pin"}, ${input.accuracyM}, ${actor.userId})`;
    }
    const [giftSupport] = await tx<{ enabled: boolean }[]>`select supports_gift_notes as enabled from org.vendor_branches where id = ${quote.branch_id} and organization_id = ${shop.id}`;
    if (input.isGift && input.giftNote?.trim() && !giftSupport?.enabled) throw ValidationError("order.gift_notes_unavailable", "This branch does not offer printed gift messages. You can still send the order as a gift without a printed note.");
    const giftNote: string | null = input.isGift && giftSupport?.enabled ? input.giftNote ?? null : null;
    const reference = referenceCode("QR");
    const [order] = await tx<{ id: string }[]>`
      insert into commerce.orders
        (reference, organization_id, vendor_id, branch_id, customer_id, channel, fulfillment_method, is_gift, gift_note, currency, subtotal_minor,
         delivery_fee_minor, service_fee_minor, total_minor, price_quote_id, delivery_address_id, customer_note, recipient_name, recipient_phone_e164)
      values (${reference}, ${shop.id}, ${shop.vendor_id}, ${quote.branch_id}, ${customerId}, 'marketplace', ${input.fulfillmentMethod}, ${input.isGift}, ${giftNote}, ${quote.currency}, ${subtotal},
              ${quote.delivery_fee}, ${quote.service_fee}, ${quote.total}, ${quoteId}, ${deliveryAddressId}, ${input.note}, ${input.recipientName}, ${input.recipientPhone})
      returning id`;
    for (const l of lines) {
      await tx`
        insert into commerce.order_items (order_id, organization_id, variant_id, product_name, variant_name, unit_price_minor, quantity, line_total_minor)
        values (${order!.id}, ${shop.id}, ${l.variantId}, ${l.productName}, 'Default', ${l.unit}, ${l.quantity}, ${l.line})`;
    }
    await tx`update pricing.price_quotes set consumed_at = now() where id = ${quoteId}`;
    const intent = await createOrderIntent(tx, {
      organizationId: shop.id,
      orderId: order!.id,
      payerUserId: actor.userId,
      reference: `QRO-${randomBytes(9).toString("base64url")}`,
      currency: quote.currency,
      amountMinor: quote.total,
      expiresAt: new Date(Date.now() + CHECKOUT_MINUTES * 60_000),
    });
    const [who] = await tx<{ email: string | null }[]>`select email::text as email from identity.users where id = ${actor.userId}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: shop.id, action: "order.placed", resourceType: "order", resourceId: order!.id, after: { reference, totalMinor: quote.total.toString() } });
    await emitEvent(tx, { type: "order.placed", aggregateType: "order", aggregateId: order!.id, organizationId: shop.id, payload: { reference } });
    return { kind: "new", reference, intent, email: who?.email ?? `customer+${customerId}@quickreach.invalid` } as const;
  });

  if (prepared.kind === "existing") return { reference: prepared.reference, checkoutUrl: prepared.url };
  const { authorizationUrl } = await initializeTransaction({
    email: prepared.email,
    amountMinor: prepared.intent.amount_minor,
    currency: prepared.intent.currency,
    reference: prepared.intent.provider_reference,
    callbackUrl: `${coreEnv().APP_URL}/orders/${prepared.reference}?payment=return`,
    metadata: { order_reference: prepared.reference, payment_intent_id: prepared.intent.id },
  });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, (tx) => setCheckoutUrl(tx, prepared.intent.id, authorizationUrl));
  return { reference: prepared.reference, checkoutUrl: authorizationUrl };
}

/** Back from the payment page: ask Paystack directly. */
export async function confirmOrderPayment(actor: Actor, reference: string, requestId: string): Promise<"paid" | "pending" | "failed" | "none"> {
  const customerId = requireCustomer(actor);
  const [row] = await db()<{ ref: string; status: string }[]>`
    select i.provider_reference as ref, i.status from finance.payment_intents i join commerce.orders o on o.id = i.order_id
    where o.reference = ${reference} and o.customer_id = ${customerId} order by i.created_at desc limit 1`;
  if (!row) return "none";
  if (["successful", "refunded", "partially_refunded"].includes(row.status)) return "paid";
  if (row.status !== "initiated" && row.status !== "pending") return "failed";
  return confirmChargeByReference(row.ref, requestId);
}

/** Pay again for an unpaid order (the payment page was closed or expired). */
export async function resumeOrderPayment(actor: Actor, reference: string, requestId: string): Promise<{ checkoutUrl: string }> {
  const customerId = requireCustomer(actor);
  const prepared = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [o] = await tx<{ id: string; organization_id: string; status: string; total: bigint; currency: string }[]>`
      select id, organization_id, status, total_minor as total, currency from commerce.orders where reference = ${reference} and customer_id = ${customerId} for update`;
    if (!o) throw NotFoundError("order");
    const latest = await latestOrderIntent(tx, o.id);
    if (latest?.status === "successful") throw ConflictError("order.already_paid", "This order is already paid for.");
    if (o.status !== "pending") throw ConflictError("order.not_payable", "This order can't be paid for any more.");
    if (latest?.status === "initiated" && latest.checkout_url && latest.expires_at.getTime() > Date.now() + 2 * 60_000) return { kind: "reuse", url: latest.checkout_url } as const;
    const intent = await createOrderIntent(tx, {
      organizationId: o.organization_id,
      orderId: o.id,
      payerUserId: actor.userId,
      reference: `QRO-${randomBytes(9).toString("base64url")}`,
      currency: o.currency,
      amountMinor: o.total,
      expiresAt: new Date(Date.now() + CHECKOUT_MINUTES * 60_000),
    });
    const [who] = await tx<{ email: string | null }[]>`select email::text as email from identity.users where id = ${actor.userId}`;
    return { kind: "new", intent, email: who?.email ?? `customer+${customerId}@quickreach.invalid` } as const;
  });
  if (prepared.kind === "reuse") return { checkoutUrl: prepared.url };
  const { authorizationUrl } = await initializeTransaction({
    email: prepared.email,
    amountMinor: prepared.intent.amount_minor,
    currency: prepared.intent.currency,
    reference: prepared.intent.provider_reference,
    callbackUrl: `${coreEnv().APP_URL}/orders/${reference}?payment=return`,
    metadata: { order_reference: reference, payment_intent_id: prepared.intent.id },
  });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, (tx) => setCheckoutUrl(tx, prepared.intent.id, authorizationUrl));
  return { checkoutUrl: authorizationUrl };
}

// ------------------------------------------------------------------ views

export type OrderStage = "awaiting_payment" | "awaiting_shop" | "preparing" | "finding_rider" | "rider_assigned" | "rider_to_shop" | "rider_arrived" | "picked_up" | "ready_for_pickup" | "on_the_way" | "rider_waiting" | "returning" | "returned" | "delivered" | "cancelled";

export type OrderView = {
  reference: string;
  fulfillmentMethod: "delivery" | "pickup";
  isGift: boolean;
  giftNote: string | null;
  shopName: string;
  shopSlug: string;
  placedAt: Date;
  /** When the payment was confirmed (null if not paid). */
  paidAt: Date | null;
  /** For a paid order the shop hasn't accepted: when it is cancelled and refunded if still not accepted. */
  acceptBy: Date | null;
  stage: OrderStage;
  prepMinutes: number | null;
  acceptedAt: Date | null;
  items: { name: string; quantity: number; total: MoneyDto }[];
  subtotal: MoneyDto;
  delivery: MoneyDto;
  /** Doorly's own fee to the customer (zero when none). */
  serviceFee: MoneyDto;
  total: MoneyDto;
  /** Doorly's commission on the items, and what the shop receives for them once delivered. */
  commission: MoneyDto;
  shopReceives: MoneyDto;
  recipientName: string | null;
  recipientPhone: string | null;
  dropoff: string;
  note: string | null;
  cancelReason: string | null;
  refund: "none" | "pending" | "done";
  deliveryReference: string | null;
  trackingToken: string | null;
  /** The branch that makes the order. */
  branchName: string | null;
  /** The code the customer gives the rider, while the order is on its way to them. */
  deliveryCode: string | null;
  riderAcceptedAt: Date | null;
  riderOnWayAt: Date | null;
  riderAtPickup: boolean;
  riderReassignmentAvailable: boolean;
};

type OrderRow = {
  id: string;
  branch_name: string | null;
  branch_line1: string | null;
  branch_area: string | null;
  reference: string;
  shop: string;
  slug: string;
  placed_at: Date;
  status: string;
  fulfillment_method: "delivery" | "pickup";
  fulfillment_status: string | null;
  is_gift: boolean;
  gift_note: string | null;
  prep_minutes: number | null;
  accepted_at: Date | null;
  subtotal: bigint;
  delivery: bigint;
  service_fee: bigint;
  discount: bigint;
  commission_bps: number | null;
  total: bigint;
  currency: string;
  recipient_name: string | null;
  recipient_phone: string | null;
  line1: string | null;
  area: string | null;
  note: string | null;
  cancel_reason: string | null;
  pay_status: string | null;
  paid_at: Date | null;
  refund_status: string | null;
  delivery_reference: string | null;
  delivery_status: string | null;
  tracking_token: string | null;
  delivery_code: string | null;
  rider_accepted_at: Date | null;
  rider_on_way_at: Date | null;
  rider_reassignment_available: boolean;
};

const ORDER_SELECT = (sql: ReturnType<typeof db>) => sql`
  select o.id, o.reference, org.display_name as shop, org.slug::text as slug, o.placed_at, o.status, o.fulfillment_method, o.is_gift, f.status as fulfillment_status, o.prep_minutes, o.accepted_at,
         o.subtotal_minor as subtotal, o.delivery_fee_minor as delivery, o.service_fee_minor as service_fee, o.discount_minor as discount, o.total_minor as total, o.currency,
         (select (q.breakdown ->> 'commissionBps')::int from pricing.price_quotes q where q.id = o.price_quote_id) as commission_bps,
         o.recipient_name, o.recipient_phone_e164 as recipient_phone, a.line1, a.area, o.customer_note as note, o.gift_note, o.cancel_reason,
         pi.status as pay_status,
         pi.succeeded_at as paid_at,
         (select r.status from finance.refunds r where r.payment_intent_id = pi.id order by r.created_at desc limit 1) as refund_status,
         d.reference as delivery_reference, d.status as delivery_status, d.tracking_token,
         (select vb.name from org.vendor_branches vb where vb.id = o.branch_id) as branch_name,
         (select ba.line1 from org.vendor_branches vb join geo.addresses ba on ba.id = vb.address_id where vb.id = o.branch_id) as branch_line1,
         (select ba.area from org.vendor_branches vb join geo.addresses ba on ba.id = vb.address_id where vb.id = o.branch_id) as branch_area,
         (select k.dropoff_code from logistics.delivery_codes k where k.delivery_id = d.id) as delivery_code,
         (select a.accepted_at from logistics.delivery_assignments a where a.delivery_id = d.id and a.status = 'accepted' limit 1) as rider_accepted_at,
         (select a.on_way_at from logistics.delivery_assignments a where a.delivery_id = d.id and a.status = 'accepted' limit 1) as rider_on_way_at,
         exists (select 1 from logistics.delivery_assignments a where a.delivery_id = d.id and a.status = 'accepted'
                 and a.accepted_at <= now() - interval '10 minutes') as rider_reassignment_available
  from commerce.orders o
  join org.organizations org on org.id = o.organization_id
  left join geo.addresses a on a.id = o.delivery_address_id
  left join lateral (select i.id, i.status, i.succeeded_at from finance.payment_intents i where i.order_id = o.id
                     order by (i.status in ('successful', 'refunded', 'partially_refunded')) desc, i.created_at desc limit 1) pi on true
  left join lateral (select f.id, f.status from commerce.fulfillments f where f.order_id = o.id order by f.created_at desc limit 1) f on true
  left join logistics.deliveries d on d.fulfillment_id = f.id`;

function stageOf(r: OrderRow): OrderStage {
  if (r.status === "cancelled" || r.status === "refunded") return "cancelled";
  if (r.status === "fulfilled" || r.delivery_status === "delivered") return "delivered";
  const paid = r.pay_status === "successful" || r.pay_status === "partially_refunded";
  if (r.status === "pending") return paid ? "awaiting_shop" : "awaiting_payment";
  if (r.status === "confirmed" || r.status === "preparing") return "preparing";
  if (r.fulfillment_method === "pickup") return r.fulfillment_status === "ready_for_pickup" ? "ready_for_pickup" : "preparing";
  if (r.delivery_status === "searching_for_driver" || !r.delivery_status) return "finding_rider";
  if (r.delivery_status === "assigned") return r.rider_on_way_at ? "rider_to_shop" : "rider_assigned";
  if (r.delivery_status === "at_pickup") return "rider_arrived";
  if (r.delivery_status === "picked_up") return "picked_up";
  if (r.delivery_status === "in_transit") return "on_the_way";
  if (r.delivery_status === "failed") return "rider_waiting";
  if (r.delivery_status === "returning") return "returning";
  if (r.delivery_status === "returned") return "returned";
  return "on_the_way";
}

type OrderItemRow = { order_id: string; name: string; quantity: number; total: bigint };

async function loadOrderItems(sql: ReturnType<typeof db>, orderIds: string[]): Promise<Map<string, OrderItemRow[]>> {
  const grouped = new Map<string, OrderItemRow[]>();
  if (orderIds.length === 0) return grouped;
  const rows = await sql<OrderItemRow[]>`
    select order_id, product_name as name, quantity, line_total_minor as total
    from commerce.order_items
    where order_id = any(${sql.array(orderIds)}::uuid[])
    order by order_id, id`;
  for (const item of rows) {
    const items = grouped.get(item.order_id) ?? [];
    items.push(item);
    grouped.set(item.order_id, items);
  }
  return grouped;
}

function toView(r: OrderRow, items: OrderItemRow[]): OrderView {
  const c = r.currency as CurrencyCode;
  const commission = applyBasisPoints(money(r.subtotal - r.discount, c), r.commission_bps ?? 0);
  return {
    reference: r.reference,
    fulfillmentMethod: r.fulfillment_method,
    isGift: r.is_gift,
    giftNote: r.gift_note,
    shopName: r.shop,
    shopSlug: r.slug,
    placedAt: r.placed_at,
    paidAt: r.paid_at,
    acceptBy: stageOf(r) === "awaiting_shop" && r.paid_at ? new Date(r.paid_at.getTime() + ACCEPT_MINUTES * 60_000) : null,
    stage: stageOf(r),
    prepMinutes: r.prep_minutes,
    acceptedAt: r.accepted_at,
    items: items.map((i) => ({ name: i.name, quantity: i.quantity, total: toDto(money(i.total, c)) })),
    subtotal: toDto(money(r.subtotal, c)),
    delivery: toDto(money(r.delivery, c)),
    serviceFee: toDto(money(r.service_fee, c)),
    total: toDto(money(r.total, c)),
    commission: toDto(commission),
    shopReceives: toDto(money(r.subtotal - r.discount - commission.amountMinor, c)),
    recipientName: r.recipient_name,
    recipientPhone: r.recipient_phone,
    dropoff: r.fulfillment_method === "pickup" ? [r.branch_name, r.branch_line1, r.branch_area].filter(Boolean).join(", ") : [r.line1, r.area].filter(Boolean).join(", "),
    note: r.note,
    cancelReason: r.cancel_reason,
    refund: r.refund_status === "succeeded" ? "done" : r.refund_status ? "pending" : "none",
    deliveryReference: r.delivery_reference,
    trackingToken: r.tracking_token,
    branchName: r.branch_name,
    deliveryCode: ["searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit", "failed"].includes(r.delivery_status ?? "") ? r.delivery_code : null,
    riderAcceptedAt: r.rider_accepted_at,
    riderOnWayAt: r.rider_on_way_at,
    riderAtPickup: r.delivery_status === "at_pickup",
    riderReassignmentAvailable: r.rider_reassignment_available,
  };
}

export async function listMyOrders(actor: Actor): Promise<OrderView[]> {
  authorize(actor, "customer.orders.view");
  const customerId = requireCustomer(actor);
  const sql = db();
  const rows = await sql<OrderRow[]>`${ORDER_SELECT(sql)} where o.customer_id = ${customerId} order by o.placed_at desc limit 50`;
  const items = await loadOrderItems(sql, rows.map((r) => r.id));
  return rows.map((r) => toView(r, items.get(r.id) ?? []));
}

export async function getMyOrder(actor: Actor, reference: string): Promise<OrderView> {
  authorize(actor, "customer.orders.view");
  const customerId = requireCustomer(actor);
  const sql = db();
  const [r] = await sql<OrderRow[]>`${ORDER_SELECT(sql)} where o.reference = ${reference} and o.customer_id = ${customerId}`;
  if (!r) throw NotFoundError("order");
  const items = await loadOrderItems(sql, [r.id]);
  return toView(r, items.get(r.id) ?? []);
}

export function authorizeShopOrderAccess(actor: Actor, permission: "orders.view" | "orders.update_status" | "orders.cancel", organizationId: string): string[] | null {
  const membership = actor.memberships.find((m) => m.organizationId === organizationId);
  if (membership && membership.branchIds !== null) {
    authorize(actor, permission, { organizationId, branchId: membership.branchIds[0] ?? null });
    return [...membership.branchIds];
  }
  authorize(actor, permission, { organizationId });
  return null;
}

/** The business's orders (paid ones, and ones already in progress or done). */
export async function listShopOrders(actor: Actor, organizationId: string): Promise<OrderView[]> {
  const branchIds = authorizeShopOrderAccess(actor, "orders.view", organizationId);
  const sql = db();
  const rows = await sql<OrderRow[]>`
    ${ORDER_SELECT(sql)}
    where o.organization_id = ${organizationId} and o.channel = 'marketplace'
      and (${branchIds === null} or o.branch_id = any(${sql.array(branchIds ?? [])}::uuid[]))
      and (o.status <> 'pending' or pi.status = 'successful')
      and (o.status in ('pending', 'confirmed', 'preparing', 'ready') or o.placed_at > now() - interval '14 days')
    order by o.placed_at desc limit 100`;
  const items = await loadOrderItems(sql, rows.map((r) => r.id));
  return rows.map((r) => ({ ...toView(r, items.get(r.id) ?? []), deliveryCode: null }));
}

// ---------------------------------------------------------- the business

async function lockShopOrder(tx: Tx, actor: Actor, permission: "orders.update_status" | "orders.cancel", organizationId: string, reference: string) {
  const [o] = await tx<{ id: string; status: string; branch_id: string; fulfillment_method: string; currency: string; paid: boolean }[]>`
    select o.id, o.status, o.branch_id, o.fulfillment_method, o.currency,
           exists (select 1 from finance.payment_intents i where i.order_id = o.id and i.status = 'successful') as paid
    from commerce.orders o where o.reference = ${reference} and o.organization_id = ${organizationId} for update`;
  if (!o) throw NotFoundError("order");
  authorize(actor, permission, { organizationId, branchId: o.branch_id });
  const membership = actor.memberships.find((m) => m.organizationId === organizationId);
  if (!membership || membership.branchIds === null || !membership.branchIds.includes(o.branch_id)) {
    throw ForbiddenError("orders.branch_operations_only", { organizationId, branchId: o.branch_id });
  }
  return o;
}

async function moveOrder(tx: Tx, orderId: string, event: string, status: string, reason?: string) {
  await tx`select set_config('app.transition_event', ${event}, true), set_config('app.transition_reason', ${reason ?? ""}, true)`;
  await tx`update commerce.orders set status = ${status}, version = version + 1 where id = ${orderId}`;
  await tx`select set_config('app.transition_event', '', true), set_config('app.transition_reason', '', true)`;
}

async function moveFulfillment(tx: Tx, orderId: string, event: string, status: string) {
  await tx`select set_config('app.transition_event', ${event}, true)`;
  await tx`update commerce.fulfillments set status = ${status}, version = version + 1 where order_id = ${orderId} and status not in ('handed_off', 'cancelled')`;
  await tx`select set_config('app.transition_event', '', true)`;
}

export async function acceptOrder(actor: Actor, organizationId: string, reference: string, prepMinutes: number, requestId: string): Promise<void> {
  if (!Number.isInteger(prepMinutes) || prepMinutes < 0 || prepMinutes > 240) throw ValidationError("order.prep_invalid", "Choose how long it will take.");
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const o = await lockShopOrder(tx, actor, "orders.update_status", organizationId, reference);
    if (o.status === "confirmed" || o.status === "preparing") return;
    if (o.status !== "pending" || !o.paid) throw ConflictError("order.cannot_accept", "This order can't be accepted.");
    await moveOrder(tx, o.id, "confirm", "confirmed");
    await tx`update commerce.orders set prep_minutes = ${prepMinutes}, accepted_at = now() where id = ${o.id}`;
    await tx`
      insert into commerce.fulfillments (order_id, organization_id, branch_id, estimated_ready_at)
      values (${o.id}, ${organizationId}, ${o.branch_id}, now() + make_interval(mins => ${prepMinutes}))`;
    await moveFulfillment(tx, o.id, "accept", "accepted");
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "order.accepted", resourceType: "order", resourceId: o.id, after: { prepMinutes } });
    const eventId = await emitEvent(tx, { type: "order.accepted", aggregateType: "order", aggregateId: o.id, organizationId, payload: { reference, prepMinutes } });
    await pushToShopper(tx, o.id, eventId, "order.accepted", (shop) => ({
      title: `Order ${reference} accepted`,
      body: prepMinutes > 0 ? `${shop} is preparing your order (about ${prepMinutes} minutes).` : `${shop} is preparing your order.`,
    }));
  });
}

/** Phone notification to the customer who placed the order. */
async function pushToShopper(tx: Tx, orderId: string, eventId: string, template: string, text: (shop: string) => { title: string; body: string }) {
  const [o] = await tx<{ user_id: string; reference: string; shop: string }[]>`
    select c.user_id, o.reference, org.display_name as shop from commerce.orders o
    join identity.customers c on c.id = o.customer_id join org.organizations org on org.id = o.organization_id where o.id = ${orderId}`;
  if (!o) return;
  const t = text(o.shop);
  await queuePush(tx, { userIds: [o.user_id], template, sourceEventId: eventId, message: { ...t, url: `/orders/${o.reference}` } });
}

/**
 * Shop orders never paid for within the payment window are cancelled (Paystack
 * is asked first, so a last-moment payment is kept). They were never shown to
 * the shop, so only the customer is told.
 */
export async function expireUnpaidOrders(requestId: string, limit = 20, budgetMs = 25_000): Promise<number> {
  const stopAt = Date.now() + budgetMs; // a time limit, so a slow Paystack can't keep this running
  const stale = await db()<{ id: string; reference: string; organization_id: string; placed_at: Date; refs: string[] }[]>`
    select o.id, o.reference, o.organization_id, o.placed_at,
           coalesce(array_agg(i.provider_reference) filter (where i.status in ('initiated', 'pending') and i.provider_reference is not null), '{}') as refs
    from commerce.orders o
    left join finance.payment_intents i on i.order_id = o.id
    where o.status = 'pending' and o.channel = 'marketplace' and o.placed_at < now() - make_interval(mins => ${UNPAID_MINUTES})
      and not exists (select 1 from finance.payment_intents p where p.order_id = o.id and p.status in ('successful', 'refunded', 'partially_refunded'))
    group by o.id
    order by o.placed_at
    limit ${limit}`;
  let cancelled = 0;
  for (const o of stale) {
    if (Date.now() > stopAt) break;
    if (await paidOrStillPaying(o.refs, o.placed_at, requestId)) continue;
    const done = await withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
      const [row] = await tx<{ status: string }[]>`select status from commerce.orders where id = ${o.id} for update`;
      if (row?.status !== "pending") return false;
      const [paid] = await tx`select 1 from finance.payment_intents where order_id = ${o.id} and status in ('successful', 'refunded', 'partially_refunded')`;
      if (paid) return false;
      const why = `Not paid within ${UNPAID_MINUTES} minutes`;
      await moveOrder(tx, o.id, "cancel", "cancelled", why);
      await tx`update commerce.orders set cancel_reason = ${why} where id = ${o.id}`;
      await cancelOpenIntents(tx, null, o.id);
      await recordAudit(tx, { actorType: "system", actorId: null, organizationId: o.organization_id, action: "order.expired_unpaid", resourceType: "order", resourceId: o.id, reason: why });
      const eventId = await emitEvent(tx, { type: "order.cancelled", aggregateType: "order", aggregateId: o.id, organizationId: o.organization_id, payload: { reference: o.reference, by: "system", reason: "unpaid" } });
      await pushToShopper(tx, o.id, eventId, "order.expired", (shop) => ({
        title: `Order ${o.reference} cancelled`,
        body: `Your order from ${shop} wasn't paid for within an hour, so it was cancelled. You can order again any time.`,
      }));
      return true;
    });
    if (done) cancelled++;
  }
  return cancelled;
}

/** How long a shop has to accept a paid order before it is cancelled and refunded. */
export const ACCEPT_MINUTES = 15;

/**
 * Paid shop orders the shop hasn't accepted within ACCEPT_MINUTES of payment
 * are cancelled and refunded in full, so a customer's money is never stuck
 * with a shop that doesn't answer. Runs from the scheduled dispatch job.
 */
export async function expireUnacceptedOrders(requestId: string, limit = 10): Promise<number> {
  const stale = await db()<{ id: string }[]>`
    select o.id
    from commerce.orders o
    join finance.payment_intents i on i.order_id = o.id and i.status = 'successful'
    where o.status = 'pending' and o.channel = 'marketplace'
      and i.succeeded_at < now() - make_interval(mins => ${ACCEPT_MINUTES})
    order by i.succeeded_at
    limit ${limit}`;
  let cancelled = 0;
  for (const s of stale) {
    const refund = await withTransaction({ actorId: null, actorType: "system", requestId }, (tx) => cancelUnaccepted(tx, s.id, null));
    if (refund !== null) cancelled++;
    await sendRefundAfterCancel(refund, requestId);
  }
  return cancelled;
}

type UnacceptedOrder = { id: string; reference: string; organization_id: string; slug: string; status: string; payer: string | null; overdue: boolean; city_id: string };

async function lockUnaccepted(tx: Tx, where: { id: string } | { reference: string }): Promise<UnacceptedOrder | undefined> {
  const [o] = await tx<UnacceptedOrder[]>`
    select o.id, o.reference, o.organization_id, org.slug::text as slug, o.status, b.city_id,
           (select i.payer_user_id from finance.payment_intents i where i.order_id = o.id and i.status = 'successful') as payer,
           coalesce((select i.succeeded_at < now() - make_interval(mins => ${ACCEPT_MINUTES})
                     from finance.payment_intents i where i.order_id = o.id and i.status = 'successful'), false) as overdue
    from commerce.orders o
    join org.organizations org on org.id = o.organization_id
    join org.vendor_branches b on b.id = o.branch_id
    where o.channel = 'marketplace' and ${"id" in where ? tx`o.id = ${where.id}` : tx`o.reference = ${where.reference}`}
    for update of o`;
  return o;
}

/**
 * Cancels a paid order the shop never accepted and asks for a full refund, in
 * the caller's transaction. `admin` is set when a staff member pressed the
 * button; otherwise it is the automatic deadline. Returns null if the order was
 * accepted, cancelled or isn't paid (nothing changes then).
 */
async function cancelUnaccepted(tx: Tx, orderId: string, admin: { userId: string; reason: string } | null) {
  const o = await lockUnaccepted(tx, { id: orderId });
  if (!o || o.status !== "pending" || !o.payer) return null; // accepted or cancelled meanwhile
  const why = `The shop didn't accept the order within ${ACCEPT_MINUTES} minutes`;
  await moveOrder(tx, o.id, "cancel", "cancelled", why);
  await tx`update commerce.orders set cancel_reason = ${why} where id = ${o.id}`;
  await moveFulfillment(tx, o.id, "cancel", "cancelled");
  await cancelOpenIntents(tx, null, o.id);
  await recordAudit(
    tx,
    admin
      ? { actorId: admin.userId, organizationId: o.organization_id, action: "order.cancelled_by_admin", resourceType: "order", resourceId: o.id, reason: admin.reason, before: { status: o.status }, after: { status: "cancelled", refund: "full" } }
      : { actorType: "system", actorId: null, organizationId: o.organization_id, action: "order.expired_unaccepted", resourceType: "order", resourceId: o.id, reason: why },
  );
  const eventId = await emitEvent(tx, { type: "order.cancelled", aggregateType: "order", aggregateId: o.id, organizationId: o.organization_id, payload: { reference: o.reference, by: admin ? "admin" : "system", reason: "not_accepted" } });
  await pushToShopper(tx, o.id, eventId, "order.not_accepted", (shop) => ({
    title: `Order ${o.reference} cancelled`,
    body: `${shop} didn't accept your order in time, so we cancelled it. Your money is being refunded in full.`,
  }));
  const users = await businessUserIds(tx, o.organization_id);
  await queuePush(tx, {
    userIds: users,
    organizationId: o.organization_id,
    template: "order.not_accepted_shop",
    sourceEventId: eventId,
    message: { title: `Order ${o.reference} was cancelled`, body: `It wasn't accepted within ${ACCEPT_MINUTES} minutes, so the customer was refunded.`, url: `/business/${o.slug}/orders` },
  });
  return requestFullRefund(tx, { orderId: o.id, requestedBy: admin?.userId ?? o.payer, reason: admin ? `${why}. Cancelled by Doorly staff: ${admin.reason}` : why });
}

/**
 * Staff cancel a paid order the shop didn't accept in time and refund the
 * customer in full (the same steps as the automatic deadline, for when it
 * hasn't run). Needs orders.cancel and refunds.create (fresh MFA) as platform
 * staff for the order's city. Refused once the shop has accepted it.
 */
export async function cancelOverdueOrderAsAdmin(actor: Actor, reference: string, reason: string, requestId: string): Promise<"cancelled" | "already_cancelled"> {
  const why = reason.trim();
  if (why.length < 3 || why.length > 300) throw ValidationError("order.reason_required", "Give a short reason (3 to 300 characters).", [{ field: "reason", issue: "Required." }]);
  const [found] = await db()<{ city_id: string }[]>`
    select b.city_id from commerce.orders o join org.vendor_branches b on b.id = o.branch_id
    where o.reference = ${reference} and o.channel = 'marketplace'`;
  if (!found) throw NotFoundError("order");
  // Platform staff only: no organizationId, so a shop's own owner can't use this.
  authorize(actor, "orders.cancel", { cityId: found.city_id });
  authorize(actor, "refunds.create", { cityId: found.city_id });
  const result = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const o = await lockUnaccepted(tx, { reference });
    if (!o) throw NotFoundError("order");
    if (o.status === "cancelled") return { refund: null, outcome: "already_cancelled" as const };
    if (o.status !== "pending") throw ConflictError("order.already_accepted", "The shop has accepted this order, so it can't be cancelled from here.");
    if (!o.payer) throw ConflictError("order.not_paid", "This order hasn't been paid, so there is nothing to refund.");
    if (!o.overdue) throw ConflictError("order.not_overdue", `The shop still has time to accept this order (${ACCEPT_MINUTES} minutes from payment).`);
    const refund = await cancelUnaccepted(tx, o.id, { userId: actor.userId, reason: why });
    return { refund, outcome: "cancelled" as const };
  });
  await sendRefundAfterCancel(result.refund, requestId);
  return result.outcome;
}

/**
 * Staff cancel a paid order the shop has accepted but not yet handed over (being
 * prepared, or ready for the customer to collect) and refund the customer in
 * full, for example when the shop can't be reached. The same stages a shop may
 * cancel itself; once a rider is involved, staff cancel the delivery instead,
 * which refunds the order. Platform staff only, with orders.cancel and
 * refunds.create (fresh MFA) for the order's city.
 */
export async function cancelAcceptedOrderAsAdmin(actor: Actor, reference: string, reason: string, requestId: string): Promise<"cancelled" | "already_cancelled"> {
  const why = reason.trim();
  if (why.length < 3 || why.length > 300) throw ValidationError("order.reason_required", "Give a short reason (3 to 300 characters).", [{ field: "reason", issue: "Required." }]);
  const [found] = await db()<{ city_id: string }[]>`
    select b.city_id from commerce.orders o join org.vendor_branches b on b.id = o.branch_id
    where o.reference = ${reference} and o.channel = 'marketplace'`;
  if (!found) throw NotFoundError("order");
  // Platform staff only: no organizationId, so a shop's own owner can't use this.
  authorize(actor, "orders.cancel", { cityId: found.city_id });
  authorize(actor, "refunds.create", { cityId: found.city_id });
  const result = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [o] = await tx<{ id: string; organization_id: string; slug: string; status: string; fulfillment_method: string }[]>`
      select o.id, o.organization_id, org.slug::text as slug, o.status, o.fulfillment_method
      from commerce.orders o join org.organizations org on org.id = o.organization_id
      where o.reference = ${reference} and o.channel = 'marketplace'
      for update of o`;
    if (!o) throw NotFoundError("order");
    if (o.status === "cancelled") return { refund: null, outcome: "already_cancelled" as const };
    if (o.status === "pending") throw ConflictError("order.not_accepted_yet", "The shop hasn't accepted this order yet. Use the overdue cancel on the Orders page once its 15 minutes are up.");
    const readyPickup = o.status === "ready" && o.fulfillment_method === "pickup";
    if (!["confirmed", "preparing"].includes(o.status) && !readyPickup) {
      throw ConflictError("order.cannot_cancel_after_handoff", o.status === "ready"
        ? "A delivery has been booked for this order. Cancel the delivery from its page instead: that refunds the order in full."
        : "This order has gone too far to cancel. Use a support refund review instead.");
    }
    const [paid] = await tx<{ yes: boolean }[]>`select true as yes from finance.payment_intents where order_id = ${o.id} and status = 'successful'`;
    if (!paid) throw ConflictError("order.not_paid", "This order has no successful payment to refund.");
    const note = `Cancelled by Doorly staff: ${why}`;
    await moveOrder(tx, o.id, "cancel", "cancelled", note);
    await tx`update commerce.orders set cancel_reason = ${note} where id = ${o.id}`;
    await tx`update commerce.order_cancellation_requests set status = 'approved', business_reason = ${note}, decided_by = ${actor.userId}, decided_at = now() where order_id = ${o.id} and status = 'pending_business'`;
    await moveFulfillment(tx, o.id, "cancel", "cancelled");
    await cancelOpenIntents(tx, null, o.id);
    await recordAudit(tx, { actorId: actor.userId, organizationId: o.organization_id, action: "order.cancelled_by_admin", resourceType: "order", resourceId: o.id, reason: why, before: { status: o.status }, after: { status: "cancelled", refund: "full" } });
    const eventId = await emitEvent(tx, { type: "order.cancelled", aggregateType: "order", aggregateId: o.id, organizationId: o.organization_id, payload: { reference, by: "admin" } });
    await pushToShopper(tx, o.id, eventId, "order.cancelled", () => ({
      title: `Order ${reference} cancelled`,
      body: `Doorly cancelled your order: ${why}. Your money is being refunded in full.`,
    }));
    await queuePush(tx, {
      userIds: await businessUserIds(tx, o.organization_id),
      organizationId: o.organization_id,
      template: "order.cancelled_by_admin_shop",
      sourceEventId: eventId,
      message: { title: `Order ${reference} was cancelled by Doorly`, body: `Reason: ${why}. The customer is being refunded, so please don't prepare it.`, url: `/business/${o.slug}/orders` },
    });
    const refund = await requestFullRefund(tx, { orderId: o.id, requestedBy: actor.userId, reason: note });
    return { refund, outcome: "cancelled" as const };
  });
  await sendRefundAfterCancel(result.refund, requestId);
  return result.outcome;
}

/** The business can't do the order: cancel it and refund the customer in full. */
export async function rejectOrder(actor: Actor, organizationId: string, reference: string, reason: string, requestId: string): Promise<void> {
  const why = reason.trim();
  if (why.length < 3 || why.length > 300) throw ValidationError("order.reason_required", "Tell the customer why (for example: out of stock).", [{ field: "reason", issue: "Required." }]);
  const refund = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const o = await lockShopOrder(tx, actor, "orders.cancel", organizationId, reference);
    if (o.status === "cancelled") return null;
    const canCancelReadyPickup = o.status === "ready" && o.fulfillment_method === "pickup";
    if (!["pending", "confirmed", "preparing"].includes(o.status) && !canCancelReadyPickup) {
      throw ConflictError("order.cannot_reject", "A rider is already handling this order. Contact Doorly if something is wrong.");
    }
    await moveOrder(tx, o.id, "cancel", "cancelled", why);
    await tx`update commerce.orders set cancel_reason = ${why} where id = ${o.id}`;
    await tx`update commerce.order_cancellation_requests set status = 'approved', business_reason = ${why}, decided_by = ${actor.userId}, decided_at = now() where order_id = ${o.id} and status = 'pending_business'`;
    await moveFulfillment(tx, o.id, "cancel", "cancelled");
    await cancelOpenIntents(tx, null, o.id);
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: o.status === "pending" ? "order.rejected" : "order.cancelled_by_business", resourceType: "order", resourceId: o.id, reason: why, before: { status: o.status } });
    const eventId = await emitEvent(tx, { type: "order.cancelled", aggregateType: "order", aggregateId: o.id, organizationId, payload: { reference, by: "business" } });
    await pushToShopper(tx, o.id, eventId, "order.cancelled", (shop) => ({
      title: `Order ${reference} cancelled`,
      body: `${shop} cancelled your order: ${why}. Your money is being refunded.`,
    }));
    return requestFullRefund(tx, { orderId: o.id, requestedBy: actor.userId, reason: `Rejected by the shop: ${why}` });
  });
  await sendRefundAfterCancel(refund, requestId);
}

/** A customer may cancel only while the business has not accepted the order. */
export async function cancelMyOrder(actor: Actor, reference: string, requestId: string): Promise<void> {
  authorize(actor, "customer.orders.view");
  const customerId = requireCustomer(actor);
  const refund = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [o] = await tx<{ id: string; organization_id: string; status: string }[]>`
      select id, organization_id, status
      from commerce.orders
      where reference = ${reference} and customer_id = ${customerId} and channel = 'marketplace'
      for update`;
    if (!o) throw NotFoundError("order");
    if (o.status === "cancelled") return null;
    if (o.status !== "pending") {
      throw ConflictError("order.customer_cancel_closed", "The business has accepted this order. Contact support to request cancellation.");
    }
    const reason = "Cancelled by customer before business acceptance";
    await moveOrder(tx, o.id, "cancel", "cancelled", reason);
    await tx`update commerce.orders set cancel_reason = ${reason} where id = ${o.id}`;
    await moveFulfillment(tx, o.id, "cancel", "cancelled");
    await cancelOpenIntents(tx, null, o.id);
    await recordAudit(tx, { actorId: actor.userId, organizationId: o.organization_id, action: "order.cancelled_by_customer", resourceType: "order", resourceId: o.id, reason });
    const eventId = await emitEvent(tx, { type: "order.cancelled", aggregateType: "order", aggregateId: o.id, organizationId: o.organization_id, payload: { reference, by: "customer" } });
    await pushToShopper(tx, o.id, eventId, "order.cancelled", (shop) => ({
      title: `Order ${reference} cancelled`,
      body: `You cancelled your order from ${shop}. Any confirmed payment is being refunded.`,
    }));
    return requestFullRefund(tx, { orderId: o.id, requestedBy: actor.userId, reason });
  });
  await sendRefundAfterCancel(refund, requestId);
}
export type OrderCancellationRequest = {
  id: string;
  orderReference: string;
  branchName: string;
  customerName: string;
  customerReason: string;
  createdAt: Date;
};

/** A customer asks the assigned branch to cancel after accepting the order. */
export async function requestMyOrderCancellation(actor: Actor, reference: string, reason: string, requestId: string): Promise<void> {
  authorize(actor, "customer.orders.view");
  const customerId = requireCustomer(actor);
  const why = reason.trim();
  if (why.length < 3 || why.length > 300) throw ValidationError("order.cancel_reason_required", "Tell the business why you want to cancel.", [{ field: "reason", issue: "Required." }]);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [o] = await tx<{ id: string; organization_id: string; branch_id: string; status: string; fulfillment_method: string; reference: string; slug: string }[]>`
      select o.id, o.organization_id, o.branch_id, o.status, o.fulfillment_method, o.reference, org.slug
      from commerce.orders o join org.organizations org on org.id = o.organization_id
      where o.reference = ${reference.trim().toUpperCase()} and o.customer_id = ${customerId} and o.channel = 'marketplace'
      for update of o`;
    if (!o) throw NotFoundError("order");
    const eligible = o.status === "confirmed" || o.status === "preparing" || (o.status === "ready" && o.fulfillment_method === "pickup");
    if (!eligible) throw ConflictError("order.cancel_request_closed", "This order can no longer be cancelled through the business. Contact Doorly support for help.");
    const [existing] = await tx<{ id: string }[]>`select id from commerce.order_cancellation_requests where order_id = ${o.id} and status = 'pending_business'`;
    if (existing) return;
    const [request] = await tx<{ id: string }[]>`
      insert into commerce.order_cancellation_requests (order_id, organization_id, branch_id, requester_user_id, customer_reason)
      values (${o.id}, ${o.organization_id}, ${o.branch_id}, ${actor.userId}, ${why}) returning id`;
    const eventId = await emitEvent(tx, { type: "order.cancellation_requested", aggregateType: "order", aggregateId: o.id, organizationId: o.organization_id, payload: { reference: o.reference } });
    const users = await businessUserIds(tx, o.organization_id);
    await queuePush(tx, { userIds: users, organizationId: o.organization_id, template: "order.cancellation_requested", sourceEventId: eventId, message: { title: `Cancellation requested for ${o.reference}`, body: `The customer wants to cancel: ${why}`, url: `/business/${o.slug}/orders` } });
    await recordAudit(tx, { actorId: actor.userId, organizationId: o.organization_id, action: "order.cancellation_requested", resourceType: "order", resourceId: o.id, reason: why, after: { cancellationRequestId: request!.id } });
  });
}

/** Latest customer cancellation request, if one exists. */
export async function getMyOrderCancellationRequest(actor: Actor, reference: string): Promise<{ status: "pending_business" | "approved" | "declined"; businessReason: string | null } | null> {
  authorize(actor, "customer.orders.view");
  const customerId = requireCustomer(actor);
  const [row] = await db()<{ status: "pending_business" | "approved" | "declined"; business_reason: string | null }[]>`
    select r.status, r.business_reason from commerce.order_cancellation_requests r
    join commerce.orders o on o.id = r.order_id
    where o.reference = ${reference.trim().toUpperCase()} and o.customer_id = ${customerId}
    order by r.created_at desc limit 1`;
  return row ? { status: row.status, businessReason: row.business_reason } : null;
}

/** Pending requests visible only to the business branches the actor can operate. */
export async function listShopCancellationRequests(actor: Actor, organizationId: string): Promise<OrderCancellationRequest[]> {
  const branchIds = authorizeShopOrderAccess(actor, "orders.view", organizationId);
  const rows = await db()<({ id: string; reference: string; branch_name: string; customer_name: string; customer_reason: string; created_at: Date })[]>`
    select r.id, o.reference, b.name as branch_name, u.display_name as customer_name, r.customer_reason, r.created_at
    from commerce.order_cancellation_requests r
    join commerce.orders o on o.id = r.order_id
    join org.vendor_branches b on b.id = r.branch_id
    join identity.users u on u.id = r.requester_user_id
    where r.organization_id = ${organizationId} and r.status = 'pending_business'
      and (${branchIds === null} or r.branch_id = any(${db().array(branchIds ?? [])}::uuid[]))
    order by r.created_at asc limit 100`;
  return rows.map((r) => ({ id: r.id, orderReference: r.reference, branchName: r.branch_name, customerName: r.customer_name, customerReason: r.customer_reason, createdAt: r.created_at }));
}

/** Branch decision: approval cancels and refunds; decline leaves the order active. */
/** Branch decision: approval cancels and refunds atomically; decline leaves the order active. */
export async function decideOrderCancellationRequest(actor: Actor, organizationId: string, requestId: string, decision: "approve" | "decline", reason: string, requestKey: string): Promise<void> {
  const why = reason.trim();
  if (why.length < 3 || why.length > 300) throw ValidationError("order.cancel_decision_reason", "Add a short reason for the customer.", [{ field: "reason", issue: "Required." }]);
  const refund = await withTransaction({ actorId: actor.userId, actorType: "user", requestId: requestKey }, async (tx) => {
    const [r] = await tx<{ id: string; order_id: string; branch_id: string; status: string; reference: string }[]>`
      select r.id, r.order_id, r.branch_id, r.status, o.reference
      from commerce.order_cancellation_requests r join commerce.orders o on o.id = r.order_id
      where r.id = ${requestId} and r.organization_id = ${organizationId}`;
    if (!r) throw NotFoundError("order_cancellation_request");
    if (r.status !== "pending_business") return null;
    const o = await lockShopOrder(tx, actor, "orders.cancel", organizationId, r.reference);
    const [lockedRequest] = await tx<{ status: string }[]>`select status from commerce.order_cancellation_requests where id = ${r.id} for update`;
    if (!lockedRequest || lockedRequest.status !== "pending_business") return null;
    if (o.status === "cancelled") throw ConflictError("order.cancel_request_stale", "This order has already been cancelled.");
    if (decision === "approve") {
      const canCancelReadyPickup = o.status === "ready" && o.fulfillment_method === "pickup";
      if (!["confirmed", "preparing"].includes(o.status) && !canCancelReadyPickup) throw ConflictError("order.cancel_request_too_late", "This order has progressed too far for the branch to cancel it. Contact Doorly support.");
      await moveOrder(tx, o.id, "cancel", "cancelled", why);
      await tx`update commerce.orders set cancel_reason = ${why} where id = ${o.id}`;
      await moveFulfillment(tx, o.id, "cancel", "cancelled");
      await cancelOpenIntents(tx, null, o.id);
      await recordAudit(tx, { actorId: actor.userId, organizationId, action: "order.cancelled_by_business", resourceType: "order", resourceId: o.id, reason: why, before: { status: o.status } });
      const eventId = await emitEvent(tx, { type: "order.cancelled", aggregateType: "order", aggregateId: o.id, organizationId, payload: { reference: r.reference, by: "business", cancellationRequestId: r.id } });
      await pushToShopper(tx, o.id, eventId, "order.cancelled", (shop) => ({ title: `Order ${r.reference} cancelled`, body: `${shop} approved your cancellation request: ${why}. Your money is being refunded.` }));
      await tx`update commerce.order_cancellation_requests set status = 'approved', business_reason = ${why}, decided_by = ${actor.userId}, decided_at = now() where id = ${r.id}`;
      await recordAudit(tx, { actorId: actor.userId, organizationId, action: "order.cancellation_request_approved", resourceType: "order", resourceId: o.id, reason: why, after: { cancellationRequestId: r.id } });
      return requestFullRefund(tx, { orderId: o.id, requestedBy: actor.userId, reason: `Customer cancellation approved: ${why}` });
    }
    await tx`update commerce.order_cancellation_requests set status = 'declined', business_reason = ${why}, decided_by = ${actor.userId}, decided_at = now() where id = ${r.id}`;
    const eventId = await emitEvent(tx, { type: "order.cancellation_request_declined", aggregateType: "order", aggregateId: o.id, organizationId, payload: { cancellationRequestId: r.id } });
    const [customer] = await tx<{ user_id: string }[]>`select c.user_id from commerce.orders o join identity.customers c on c.id = o.customer_id where o.id = ${o.id}`;
    await queuePush(tx, { userIds: customer ? [customer.user_id] : [], organizationId, template: "order.cancellation_request_declined", sourceEventId: eventId, message: { title: "Cancellation request update", body: `The branch cannot cancel this order: ${why}. Contact Doorly support if you need us to review it.`, url: `/orders/${r.reference}` } });
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "order.cancellation_request_declined", resourceType: "order", resourceId: o.id, reason: why, after: { cancellationRequestId: r.id } });
    return null;
  });
  await sendRefundAfterCancel(refund, requestKey);
}
/** The order is packed: send a rider. */
export async function markOrderReady(actor: Actor, organizationId: string, reference: string, requestId: string): Promise<{ deliveryReference: string | null }> {
  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const o = await lockShopOrder(tx, actor, "orders.update_status", organizationId, reference);
    const [cancellationPending] = await tx`select 1 from commerce.order_cancellation_requests where order_id = ${o.id} and status = 'pending_business'`;
    if (cancellationPending) throw ConflictError("order.cancellation_request_pending", "Resolve the customer cancellation request before sending this order to a rider.");
    if (o.status !== "confirmed" && o.status !== "preparing" && o.status !== "ready") throw ConflictError("order.cannot_ready", "Accept the order first.");
    const [f] = await tx<{ id: string; status: string }[]>`select id, status from commerce.fulfillments where order_id = ${o.id} and status <> 'cancelled' order by created_at desc limit 1 for update`;
    if (!f) throw ConflictError("order.cannot_ready", "Accept the order first.");
    if (o.fulfillment_method === "pickup" && o.status === "ready") return { deliveryReference: null };
    if (o.status !== "ready") {
      await moveOrder(tx, o.id, "mark_ready", "ready");
      await moveFulfillment(tx, o.id, "mark_ready", "ready_for_pickup");
      await tx`update commerce.fulfillments set ready_at = now() where id = ${f.id}`;
    }
    if (o.fulfillment_method === "pickup") {
      const eventId = await emitEvent(tx, { type: "order.ready_for_pickup", aggregateType: "order", aggregateId: o.id, organizationId, payload: { reference } });
      await pushToShopper(tx, o.id, eventId, "order.ready_for_pickup", (shop) => ({
        title: `Order ${reference} is ready for collection`,
        body: `Your order from ${shop} is ready. Collect it from the selected branch.`,
      }));
      await recordAudit(tx, { actorId: actor.userId, organizationId, action: "order.ready_for_collection", resourceType: "order", resourceId: o.id });
      return { deliveryReference: null };
    }
    const [d] = await tx<{ currency: string; delivery_fee: bigint; service_fee: bigint; branch_id: string; city_id: string; name: string; phone: string; line1: string; area: string | null; landmark: string | null; instructions: string | null; lat: number; lng: number; bps: number | null; size_class: string | null; is_gift: boolean }[]>`
      select o.currency, o.delivery_fee_minor as delivery_fee, o.service_fee_minor as service_fee, o.branch_id, b.city_id, o.is_gift,
             o.recipient_name as name, o.recipient_phone_e164 as phone, a.line1, a.area, a.landmark, a.delivery_instructions as instructions,
             extensions.st_y(l.point) as lat, extensions.st_x(l.point) as lng,
             (q.breakdown ->> 'riderShareBps')::int as bps, q.breakdown ->> 'sizeClass' as size_class
      from commerce.orders o
      join org.vendor_branches b on b.id = o.branch_id
      join geo.addresses a on a.id = o.delivery_address_id
      join lateral (select * from geo.locations l where l.address_id = a.id order by l.captured_at desc limit 1) l on true
      left join pricing.price_quotes q on q.id = o.price_quote_id
      where o.id = ${o.id}`;
    if (!d) throw NotFoundError("order");
    const riderPay = applyBasisPoints(money(d.delivery_fee, d.currency as CurrencyCode), d.bps ?? 8000);
    const delivery = await createOrderDelivery(tx, {
      orderId: o.id,
      organizationId,
      fulfillmentId: f.id,
      branchId: d.branch_id,
      cityId: d.city_id,
      currency: d.currency,
      feeMinor: d.delivery_fee + d.service_fee,
      riderPayMinor: riderPay.amountMinor,
      sizeClass: d.size_class ?? "small",
      dropoff: { line1: d.line1, area: d.area, landmark: d.landmark, instructions: [d.instructions, d.is_gift ? "This is a gift delivery. Please handle it as a gift." : null].filter(Boolean).join(" · ") || null, latitude: d.lat, longitude: d.lng, name: d.name, phone: d.phone },
    });
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "order.ready", resourceType: "order", resourceId: o.id, after: { delivery: delivery.reference } });
    return { deliveryReference: delivery.reference };
  });
}

/** Completes a pickup after either the branch or the customer confirms handover. */
async function completePickupCollection(tx: Tx, actorId: string, organizationId: string, orderId: string, currency: string, reference: string): Promise<void> {
  const [f] = await tx<{ id: string }[]>`select id from commerce.fulfillments where order_id = ${orderId} and status = 'ready_for_pickup' order by created_at desc limit 1 for update`;
  if (!f) throw ConflictError("order.not_ready", "This order is not ready for collection.");
  await moveFulfillment(tx, orderId, "hand_off", "handed_off");
  await tx`update commerce.fulfillments set handed_off_at = now() where id = ${f.id}`;
  await moveOrder(tx, orderId, "fulfil", "fulfilled");
  await recordOrderFulfilled(tx, { orderId, organizationId, currency: currency as CurrencyCode });
  const eventId = await emitEvent(tx, { type: "order.fulfilled", aggregateType: "order", aggregateId: orderId, organizationId, payload: { reference, fulfillmentMethod: "pickup" } });
  await pushToShopper(tx, orderId, eventId, "order.collected", (shop) => ({
    title: `Order ${reference} collected`,
    body: `Your order from ${shop} has been marked as collected. Enjoy!`,
  }));
  await recordAudit(tx, { actorId, organizationId, action: "order.pickup_collected", resourceType: "order", resourceId: orderId });
}

/** The business confirms that a customer has collected a pickup order. */
export async function markPickupCollected(actor: Actor, organizationId: string, reference: string, requestId: string): Promise<void> {
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const o = await lockShopOrder(tx, actor, "orders.update_status", organizationId, reference);
    if (o.fulfillment_method !== "pickup") throw ConflictError("order.not_pickup", "This order is set for delivery.");
    if (o.status === "fulfilled") return;
    if (o.status !== "ready") throw ConflictError("order.not_ready", "Mark the order ready for collection first.");
    await completePickupCollection(tx, actor.userId, organizationId, o.id, o.currency, reference);
  });
}

/** The customer may also confirm collection, but only for their own ready pickup order. */
export async function markMyPickupCollected(actor: Actor, reference: string, requestId: string): Promise<void> {
  authorize(actor, "customer.orders.view");
  const customerId = requireCustomer(actor);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [o] = await tx<{ id: string; status: string; fulfillment_method: string; organization_id: string; currency: string }[]>`
      select id, status, fulfillment_method, organization_id, currency
      from commerce.orders
      where reference = ${reference} and customer_id = ${customerId}
      for update`;
    if (!o) throw NotFoundError("order");
    if (o.fulfillment_method !== "pickup") throw ConflictError("order.not_pickup", "This order is set for delivery.");
    if (o.status === "fulfilled") return;
    if (o.status !== "ready") throw ConflictError("order.not_ready", "This order is not ready for collection yet.");
    await completePickupCollection(tx, actor.userId, o.organization_id, o.id, o.currency, reference);
  });
}
// ------------------------------------------------------------ tab counts

/** Paid orders the business hasn't accepted yet (shown beside its Orders tab). */
export async function countNewShopOrders(actor: Actor, organizationId: string): Promise<number> {
  const branchIds = authorizeShopOrderAccess(actor, "orders.view", organizationId);
  const sql = db();
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from commerce.orders o
    where o.organization_id = ${organizationId} and o.channel = 'marketplace' and o.status = 'pending'
      and (${branchIds === null} or o.branch_id = any(${sql.array(branchIds ?? [])}::uuid[]))
      and exists (select 1 from finance.payment_intents i where i.order_id = o.id and i.status = 'successful')`;
  return row?.n ?? 0;
}

/**
 * New orders waiting for the business to accept (paid, not yet accepted):
 * how many, and the newest one (reference and when it was placed). The business pages check this
 * every few seconds, to update "Orders (n)" and pop up an alert.
 */
export async function newShopOrders(actor: Actor, organizationId: string): Promise<{ count: number; newest: string | null; newestAt: string | null }> {
  const branchIds = authorizeShopOrderAccess(actor, "orders.view", organizationId);
  const sql = db();
  const [row] = await sql<{ n: number; newest: string | null; newest_at: Date | null }[]>`
    select count(*)::int as n, (array_agg(o.reference order by o.placed_at desc))[1] as newest, max(o.placed_at) as newest_at
    from commerce.orders o
    where o.organization_id = ${organizationId} and o.channel = 'marketplace' and o.status = 'pending'
      and (${branchIds === null} or o.branch_id = any(${sql.array(branchIds ?? [])}::uuid[]))
      and exists (select 1 from finance.payment_intents i where i.order_id = o.id and i.status = 'successful')`;
  return { count: row?.n ?? 0, newest: row?.newest ?? null, newestAt: row?.newest_at ? new Date(row.newest_at).toISOString() : null };
}

/** The customer's orders still on their way (shown beside their Orders tab). */
export async function countMyLiveOrders(actor: Actor): Promise<number> {
  if (!actor.customerId) return 0;
  const [row] = await db()<{ n: number }[]>`
    select count(*)::int as n from commerce.orders o
    where o.customer_id = ${actor.customerId} and o.status in ('pending', 'confirmed', 'preparing', 'ready')
      and o.placed_at > now() - interval '3 days'`;
  return row?.n ?? 0;
}
