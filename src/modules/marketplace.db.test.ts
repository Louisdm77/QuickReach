import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Customers ordering from businesses, end to end against a real database:
 * shop, checkout, Paystack payment (a stand-in API with correctly signed
 * webhooks), the business accepting and marking ready, a rider delivering,
 * the business's money, refunds and payouts. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;
const SECRET = "sk_test_quickreach_marketplace_test";

const paystack = { refunds: 0 };
/** What the stand-in Paystack answers when asked about a payment: a charge, or "down". */
const verifyAnswers = new Map<string, Record<string, unknown> | "down">();
const txId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const u = String(input);
  const json = (data: unknown) => new Response(JSON.stringify({ status: true, message: "ok", data }), { status: 200 });
  if (u.endsWith("/transaction/initialize")) {
    const body = JSON.parse(String(init?.body)) as { reference: string };
    return json({ authorization_url: `https://checkout.paystack.com/${body.reference}` });
  }
  if (u.includes("/transaction/verify/")) {
    const answer = verifyAnswers.get(decodeURIComponent(u.split("/transaction/verify/")[1] ?? ""));
    if (answer === "down") return new Response("unavailable", { status: 503 });
    if (answer) return json(answer);
    return new Response(JSON.stringify({ status: false, message: "Transaction reference not found" }), { status: 404 });
  }
  if (u.endsWith("/bank?country=nigeria&currency=NGN&perPage=200")) {
    return json([{ name: "Access Bank", code: "044", active: true }]);
  }
  if (u.includes("/bank/resolve?")) return json({ account_name: "Branch Payee" });
  if (u.endsWith("/transferrecipient")) return json({ recipient_code: `RCP_${crypto.randomUUID()}`, details: { bank_name: "Access Bank" } });
  if (u.endsWith("/transfer")) return json({ transfer_code: `TRF_${crypto.randomUUID()}`, status: "success" });
  if (u.endsWith("/refund")) {
    paystack.refunds++;
    return json({ id: txId(), status: "pending" });
  }
  return new Response("not found", { status: 404 });
});
const sign = (body: string) => createHmac("sha512", SECRET).update(body).digest("hex");

const DUGBE = { latitude: 7.3886, longitude: 3.8912 };
const BODIJA = { latitude: 7.4352, longitude: 3.9133 };

describe.skipIf(!url)("marketplace orders (database)", () => {
  let logistics: typeof import("@/modules/logistics/server");
  let orders: typeof import("@/modules/orders/server");
  let catalog: typeof import("@/modules/catalog/server");
  let payments: typeof import("@/modules/payments/server");
  let sql: import("@/platform/db").Sql;
  /** The receiver's code, read straight from the database (businesses never see it). */
  const dropoffCodeOf = async (ref: string) =>
    (await sql<{ c: string }[]>`select k.dropoff_code as c from logistics.delivery_codes k join logistics.deliveries d on d.id = k.delivery_id where d.reference = ${ref}`)[0]!.c;

  let owner: Actor;
  let branchOperator: Actor;
  let customer: Actor;
  let orgId = "";
  let slug = "";
  let variantId = "";
  let ibadanId = "";
  const admin: Actor = { userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };

  const checkout = (quantity = 2, overrides: Record<string, unknown> = {}) => ({
    shopSlug: slug,
    fulfillmentMethod: "delivery" as const,
    isGift: false,
    items: [{ variantId, quantity }],
    recipientName: "Bisi Buyer",
    recipientPhone: "+2348059991111",
    line1: "5 Dugbe Market Road",
    area: "Dugbe",
    landmark: "Beside the filling station",
    instructions: null,
    ...DUGBE,
    accuracyM: 20,
    note: "No pepper",
    ...overrides,
  });

  const makeUser = async (prefix: string) => {
    const id = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${id}, ${`${prefix}-${id.slice(0, 8)}@example.com`}, now())`;
    return id;
  };
  const makeCustomer = async (): Promise<Actor> => {
    const userId = await makeUser("buyer");
    await orders.becomeCustomer(userId, "req");
    const [c] = await sql<{ id: string }[]>`select id from identity.customers where user_id = ${userId}`;
    return { userId, platformRoles: [], memberships: [], driverId: null, customerId: c!.id, mfaVerifiedAt: null };
  };
  const makeRider = async (): Promise<Actor> => {
    const userId = await makeUser("mrider");
    const fleet = await import("@/modules/fleet/server");
    const phone = `+23481${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    await fleet.applyAsRider(userId, { phone, cityId: ibadanId, vehicleType: "motorcycle", plateNumber: `MK${userId.slice(0, 6).toUpperCase()}`, make: null, model: null, color: "Blue" }, "req");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${userId}`;
    await sql`update fleet.drivers set profile_photo_path = ${driver!.id + "/profile-fixture.jpg"} where id = ${driver!.id}`;
    await fleet.reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    return { userId, platformRoles: [], memberships: [], driverId: driver!.id, customerId: null, mfaVerifiedAt: null };
  };
  const intentOf = async (reference: string) => {
    const [row] = await sql<{ ref: string; amount: bigint; status: string }[]>`
      select i.provider_reference as ref, i.amount_minor as amount, i.status from finance.payment_intents i
      join commerce.orders o on o.id = i.order_id where o.reference = ${reference} order by i.created_at desc limit 1`;
    return row!;
  };
  const pay = async (reference: string) => {
    const intent = await intentOf(reference);
    const body = JSON.stringify({ event: "charge.success", data: { id: txId(), reference: intent.ref, amount: Number(intent.amount), currency: "NGN", fees: 3000, paid_at: new Date().toISOString() } });
    expect((await logistics.handlePaystackWebhook(body, sign(body), "req")).status).toBe(200);
    return body;
  };
  const placePaid = async (who: Actor, quantity = 1) => {
    const quote = await orders.quoteOrder(who, checkout(quantity), "req");
    const { reference } = await orders.placeOrder(who, quote.quoteId, checkout(quantity), "req");
    await pay(reference);
    return { reference, quote };
  };
  const deliverPaidOrder = async () => {
    const { reference } = await placePaid(customer, 1);
    await orders.acceptOrder(branchOperator, orgId, reference, 20, "req");
    const { deliveryReference } = await orders.markOrderReady(branchOperator, orgId, reference, "req");
    if (!deliveryReference) throw new Error("Expected a delivery reference.");
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    await logistics.acceptJob(rider, deliveryReference, "req");
    const detail = await logistics.getOrganizationDelivery(owner, orgId, deliveryReference);
    await logistics.arriveAtPickup(rider, deliveryReference, "req");
    await logistics.confirmPickup(rider, deliveryReference, detail.pickupCode!, "req");
    await logistics.confirmDropoff(rider, deliveryReference, await dropoffCodeOf(deliveryReference), "req");
    await logistics.setRiderOnline(rider, false, "req");
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("delivered");
    return reference;
  };



  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    vi.stubEnv("PAYSTACK_SECRET_KEY", SECRET);
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "pk_test_quickreach_marketplace_test");
    vi.stubGlobal("fetch", fakeFetch);
    logistics = await import("@/modules/logistics/server");
    orders = await import("@/modules/orders/server");
    catalog = await import("@/modules/catalog/server");
    payments = await import("@/modules/payments/server");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    ibadanId = city!.id;
    const geo = await import("@/modules/geo/server");
    const pricing = await import("@/modules/pricing/server");
    await geo.setDeliveryArea(admin, ibadanId, { latitude: 7.3775, longitude: 3.947, radiusKm: 25 }, "req");
    await pricing.savePriceSettings(admin, ibadanId, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: null, expressSurchargeMinor: null, largeSurchargeMinor: null, bulkySurchargeMinor: null }, "req");
    await geo.setCityStatus(admin, ibadanId, "pilot", "req").catch(() => undefined);
    // Jobs left waiting by earlier runs would crowd the riders' job list.
    await sql`update logistics.deliveries set status = 'cancelled' where status = 'searching_for_driver'`;

    const ownerId = await makeUser("vendor");
    const orgs = await import("@/modules/organizations/server");
    ({ slug } = await orgs.registerBusiness(ownerId, { businessName: "Mama Put Test Kitchen", vendorType: "social_seller", sellsOnMarketplace: true, usesLogistics: true, branchName: "Bodija", cityId: ibadanId, line1: "2 Bodija Estate", area: "Bodija", landmark: "Near the gate", phone: "+2348031235555", ...BODIJA, accuracyM: 15 }, "req"));
    const [org] = await sql<{ id: string }[]>`select id from org.organizations where slug = ${slug}`;
    orgId = org!.id;
    owner = { userId: ownerId, platformRoles: [], memberships: [{ organizationId: orgId, role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };
    const [primaryBranch] = await sql<{ id: string }[]>`select id from org.vendor_branches where organization_id = ${orgId} order by created_at limit 1`;
    branchOperator = { ...owner, memberships: [{ organizationId: orgId, role: "branch_manager", branchIds: [primaryBranch!.id] }] };
    await orgs.reviewBusiness(admin, orgId, { decision: "approve", note: null }, "req");
    await catalog.saveProduct(owner, orgId, null, { name: "Jollof rice and chicken", description: "With plantain", price: "2500", sizeClass: "small", active: true }, "req");
    await catalog.saveShopHours(owner, orgId, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" })), "req"); // open all day, so tests pass at any hour
    variantId = (await catalog.getShop(slug))!.products[0]!.variantId;
    customer = await makeCustomer();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("lists verified shops in pages and ranks them by the customer's saved location", async () => {
    const directory = await catalog.listShops(ibadanId, "jollof", {
      page: 1,
      latitude: DUGBE.latitude,
      longitude: DUGBE.longitude,
    });
    expect(directory.shops.map((s) => s.slug)).toContain(slug);
    expect(directory.total).toBeGreaterThanOrEqual(1);
    expect(directory.page).toBe(1);
    expect(directory.pageSize).toBe(24);
    expect(directory.shops.find((s) => s.slug === slug)?.distanceKm).toEqual(expect.any(Number));
    expect(directory.shops.find((s) => s.slug === slug)?.openNow).toBe(true);

    const byArea = await catalog.listShops(ibadanId, "Bodija");
    expect(byArea.shops.map((s) => s.slug)).toContain(slug);

    const outOfRange = await catalog.listShops(ibadanId, null, { page: 999 });
    expect(outOfRange.page).toBe(Math.max(1, Math.ceil(outOfRange.total / outOfRange.pageSize)));
    const shop = await catalog.getShop(slug);
    expect(shop?.open).toBe(true);
    expect(shop?.products[0]?.price.amount_minor).toBe("250000");
  });

  it("keeps printed gift-note capability on the selected branch", async () => {
    const branchId = (await catalog.getShop(slug))!.branches[0]!.id;
    expect((await catalog.getShop(slug))!.branches[0]!.supportsGiftNotes).toBe(false);
    await catalog.setGiftNotesEnabled(branchOperator, orgId, branchId, true, "req");
    expect((await catalog.getShop(slug))!.branches[0]!.supportsGiftNotes).toBe(true);
    await catalog.setGiftNotesEnabled(owner, orgId, branchId, false, "req");
    expect((await catalog.getShop(slug))!.branches[0]!.supportsGiftNotes).toBe(false);
  });

  it("lets the owner assign and revoke branch staff accounts", async () => {
    const orgs = await import("@/modules/organizations/server");
    const staffUserId = await makeUser("teamstaff");
    const [branch] = await sql<{ id: string }[]>`select id from org.vendor_branches where organization_id = ${orgId} order by created_at limit 1`;
    const ownerWithRecentMfa: Actor = { ...owner, mfaVerifiedAt: new Date() };
    const [staffEmail] = await sql<{ email: string }[]>`select email::text as email from identity.users where id = ${staffUserId}`;
    await orgs.addBusinessStaff(ownerWithRecentMfa, orgId, {
      email: staffEmail!.email,
      role: "branch_manager",
      branchId: branch!.id,
    }, "req");
    const members = await orgs.listBusinessStaff(owner, orgId);
    expect(members.some((m) => m.email === staffEmail!.email && m.role === "branch_manager" && m.branchId === branch!.id)).toBe(true);
    const member = members.find((m) => m.email === staffEmail!.email)!;
    await orgs.removeBusinessStaff(ownerWithRecentMfa, orgId, member.id, "req");
    expect((await orgs.listBusinessStaff(owner, orgId)).some((m) => m.id === member.id)).toBe(false);
  });

  it("assigns business managers access to all branches without a branch scope", async () => {
    const orgs = await import("@/modules/organizations/server");
    const managerUserId = await makeUser("teammanager");
    const [managerEmail] = await sql<{ email: string }[]>`select email::text as email from identity.users where id = ${managerUserId}`;
    const ownerWithRecentMfa: Actor = { ...owner, mfaVerifiedAt: new Date() };
    await orgs.addBusinessStaff(ownerWithRecentMfa, orgId, {
      email: managerEmail!.email,
      role: "manager",
    }, "req");
    const members = await orgs.listBusinessStaff(owner, orgId);
    const manager = members.find((m) => m.email === managerEmail!.email);
    expect(manager).toMatchObject({ role: "manager", branchId: null, branchName: "All branches" });
    const [membership] = await sql<{ role_code: string; all_branches: boolean }[]>`
      select role_code, all_branches from org.organization_members
      where organization_id = ${orgId} and user_id = ${managerUserId} and status = 'active'`;
    expect(membership).toMatchObject({ role_code: "manager", all_branches: true });
    await orgs.removeBusinessStaff(ownerWithRecentMfa, orgId, manager!.id, "req");
  });

  it("allows a business owner to shop while retaining business access", async () => {
    await orders.becomeCustomer(owner.userId, "req");
    const [profile] = await sql<{ id: string }[]>`
      select id from identity.customers where user_id = ${owner.userId}`;
    expect(profile).toBeDefined();

    const ownerAsCustomer: Actor = { ...owner, customerId: profile!.id };
    const quote = await orders.quoteOrder(ownerAsCustomer, checkout(), "req");
    expect(quote.subtotal.amount_minor).toBe("500000");

    // A business-scoped actor does not gain customer checkout permissions implicitly.
    await expect(orders.quoteOrder(owner, checkout(), "req")).rejects.toThrow();
    expect(owner.memberships).toContainEqual({ organizationId: orgId, role: "owner", branchIds: null });
  });

  it("prices on the server and refuses a changed cart", async () => {
    const quote = await orders.quoteOrder(customer, checkout(2), "req");
    expect(quote.subtotal.amount_minor).toBe("500000");
    expect(BigInt(quote.total.amount_minor)).toBe(500_000n + BigInt(quote.delivery.amount_minor));
    await expect(orders.placeOrder(customer, quote.quoteId, checkout(3), "req")).rejects.toThrow(/cart or delivery location changed/);
    const other = await makeCustomer();
    await expect(orders.placeOrder(other, quote.quoteId, checkout(2), "req")).rejects.toThrow();
  });

  it("shows sold-out products but refuses to sell them until they're back in stock", async () => {
    const productId = (await catalog.getShop(slug))!.products[0]!.id;
    const other = await makeCustomer();
    await expect(catalog.setProductSoldOut(other, orgId, productId, true, "req")).rejects.toThrow();
    await catalog.setProductSoldOut(owner, orgId, productId, true, "req");
    const shop = (await catalog.getShop(slug))!;
    expect(shop.products.find((p) => p.id === productId)?.soldOut).toBe(true); // still listed
    expect((await catalog.listProducts(owner, orgId)).find((p) => p.id === productId)?.soldOut).toBe(true);
    await expect(orders.quoteOrder(customer, checkout(1), "req")).rejects.toThrow(/sold out/);
    await catalog.setProductSoldOut(owner, orgId, productId, false, "req");
    expect((await orders.quoteOrder(customer, checkout(1), "req")).subtotal.amount_minor).toBe("250000");
  });

  it("takes orders only in opening hours, and shows when it opens next", async () => {
    const other = await makeCustomer();
    await expect(catalog.saveShopHours(other, orgId, [{ weekday: 1, opens: "08:00", closes: "20:00" }], "req")).rejects.toThrow();
    await expect(catalog.saveShopHours(owner, orgId, [], "req")).rejects.toThrow(/at least one day/);
    await expect(catalog.saveShopHours(owner, orgId, [{ weekday: 1, opens: "20:00", closes: "08:00" }], "req")).rejects.toThrow(/later than/);

    // Open only on a day that isn't today (in Lagos): closed now.
    const lagosDay = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "short" }).format(new Date()));
    const otherDay = (lagosDay + 2) % 7;
    await catalog.saveShopHours(owner, orgId, [{ weekday: otherDay, opens: "09:00", closes: "17:00" }], "req");
    expect(await catalog.getShopHours(owner, orgId)).toEqual([{ weekday: otherDay, opens: "09:00", closes: "17:00" }]);
    const shop = (await catalog.getShop(slug))!;
    expect(shop.openNow).toBe(false);
    expect(shop.opensNext).toMatch(/at 9:00am$/);
    const listed = (await catalog.listShops(null, null)).shops.find((x) => x.slug === slug)!;
    expect(listed.openNow).toBe(false);
    await expect(orders.quoteOrder(customer, checkout(1), "req")).rejects.toThrow(/closed right now/);

    await catalog.saveShopHours(owner, orgId, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" })), "req");
    expect((await catalog.getShop(slug))!.openNow).toBe(true);
    expect((await orders.quoteOrder(customer, checkout(1), "req")).subtotal.amount_minor).toBe("250000");
  });

  it("sells options with their own price, named on the order", async () => {
    const base = { name: "Test Jollof", description: null, price: "2000", sizeClass: "small" as const, active: true };
    const { id } = await catalog.saveProduct(owner, orgId, null, { ...base, options: [{ name: "Large", price: "3500" }, { name: "Family pack", price: "7000" }] }, "req");
    const product = (await catalog.getShop(slug))!.products.find((p) => p.id === id)!;
    expect(product.price.amount_minor).toBe("200000");
    expect(product.options.map((o) => [o.name, o.price.amount_minor])).toEqual([["Large", "350000"], ["Family pack", "700000"]]);
    expect((await catalog.listProducts(owner, orgId)).filter((p) => p.id === id)).toHaveLength(1); // one card, not one per option
    const large = product.options[0]!.variantId;
    const order = { ...checkout(1), items: [{ variantId: large, quantity: 2 }, { variantId: product.variantId, quantity: 1 }] };
    const quote = await orders.quoteOrder(customer, order, "req");
    expect(quote.subtotal.amount_minor).toBe("900000");
    expect(quote.lines.map((l) => l.name)).toEqual(expect.arrayContaining(["Test Jollof (Large)", "Test Jollof"]));

    // Editing: change a price, drop an option. The dropped one can't be ordered any more.
    await catalog.saveProduct(owner, orgId, id, { ...base, options: [{ name: "large", price: "4000" }] }, "req");
    const edited = (await catalog.getShop(slug))!.products.find((p) => p.id === id)!;
    expect(edited.options.map((o) => [o.name, o.price.amount_minor, o.variantId])).toEqual([["large", "400000", large]]);
    const family = product.options[1]!.variantId;
    await expect(orders.quoteOrder(customer, { ...checkout(1), items: [{ variantId: family, quantity: 1 }] }, "req")).rejects.toThrow(/no longer available/);
    await catalog.archiveProduct(owner, orgId, id, "req");
  });

  it("runs an order from payment to the customer's door, and the business is owed the item money", async () => {
    const quote = await orders.quoteOrder(customer, checkout(2), "req");
    const placed = await orders.placeOrder(customer, quote.quoteId, checkout(2), "req");
    expect(placed.checkoutUrl).toContain("checkout.paystack.com/QRO-");
    expect((await orders.placeOrder(customer, quote.quoteId, checkout(2), "req")).reference).toBe(placed.reference); // pressing twice
    const { reference } = placed;
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("awaiting_payment");
    expect((await orders.listShopOrders(owner, orgId)).map((o) => o.reference)).not.toContain(reference); // unpaid orders stay hidden

    const body = await pay(reference);
    expect((await logistics.handlePaystackWebhook(body, sign(body), "req")).status).toBe(200); // replay is harmless
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("awaiting_shop");
    const [sms] = await sql<{ n: number }[]>`
      select count(*)::int as n from engagement.notifications where template_code = 'order.vendor_new' and variables ->> 'orderId' = (select id::text from commerce.orders where reference = ${reference})`;
    expect(sms?.n).toBe(1);
    expect((await orders.listShopOrders(owner, orgId)).find((o) => o.reference === reference)?.stage).toBe("awaiting_shop");

    await expect(orders.markOrderReady(branchOperator, orgId, reference, "req")).rejects.toThrow(/Accept the order first/);
    await orders.acceptOrder(branchOperator, orgId, reference, 20, "req");
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("preparing");
    const { deliveryReference } = await orders.markOrderReady(branchOperator, orgId, reference, "req");
    if (!deliveryReference) throw new Error("Expected a delivery reference for a delivery order.");
    expect((await orders.markOrderReady(branchOperator, orgId, reference, "req")).deliveryReference).toBe(deliveryReference); // only one rider
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("finding_rider");
    await expect(orders.rejectOrder(branchOperator, orgId, reference, "Changed my mind", "req")).rejects.toThrow(/rider/);
    // Admin's delivery list shows it as paid online (the order's payment covers the delivery).
    expect((await logistics.listDeliveriesForOps(admin, "open")).find((x) => x.reference === deliveryReference)?.payment).toBe("paid");

    const [d] = await sql<{ fee: bigint; rider_pay: bigint; status: string; payer: string }[]>`
      select fee_minor as fee, rider_pay_minor as rider_pay, status, payer from logistics.deliveries where reference = ${deliveryReference}`;
    expect(d?.status).toBe("searching_for_driver");
    expect(d?.payer).toBe("order_prepaid");
    expect(d?.fee).toBe(BigInt(quote.delivery.amount_minor));
    expect(d!.rider_pay).toBeGreaterThan(0n);
    expect(d!.rider_pay).toBeLessThan(d!.fee);

    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    await logistics.acceptJob(rider, deliveryReference, "req");
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("rider_assigned");
    const detail = await logistics.getOrganizationDelivery(owner, orgId, deliveryReference);
    await logistics.arriveAtPickup(rider, deliveryReference, "req");
    await logistics.confirmPickup(rider, deliveryReference, detail.pickupCode!, "req");
    const moving = await orders.getMyOrder(customer, reference);
    expect(moving.stage).toBe("on_the_way");
    expect(moving.trackingToken).toBeTruthy();
    // Only the customer sees their delivery code; the shop never does.
    expect(moving.deliveryCode).toBe(await dropoffCodeOf(deliveryReference));
    expect((await orders.listShopOrders(owner, orgId)).find((o) => o.reference === reference)?.deliveryCode).toBeNull();
    expect(detail.dropoffCode).toBeNull();
    const paid = await logistics.confirmDropoff(rider, deliveryReference, await dropoffCodeOf(deliveryReference), "req");
    expect(paid).toBeTruthy();
    await logistics.setRiderOnline(rider, false, "req");

    const done = await orders.getMyOrder(customer, reference);
    expect(done.stage).toBe("delivered");
    const money = await payments.getBusinessEarnings(owner, orgId);
    expect(money.owed.amount_minor).toBe("500000");
    expect(money.sales.find((s) => s.reference === reference)?.status).toBe("fulfilled");
    // Ratings are optional post-delivery data and are saved once per target.
    const reviews = await import("@/modules/reviews/server");
    const beforeRating = await reviews.orderRatingState(customer, reference);
    expect(beforeRating.canRate).toBe(true);
    expect(beforeRating.shopRating).toBeNull();
    expect(beforeRating.riderRating).toBeNull();
    await reviews.rateOrder(customer, reference, { shopRating: 5, riderRating: 4, comment: "Delivered promptly." }, "req_rating");
    await reviews.rateOrder(customer, reference, { shopRating: 2, riderRating: 1, comment: "Duplicate attempt." }, "req_rating_retry");
    const afterRating = await reviews.orderRatingState(customer, reference);
    expect(afterRating.shopRating).toBe(5);
    expect(afterRating.riderRating).toBe(4);
    const shopSummary = await reviews.shopReviewSummary(orgId, 5);
    expect(shopSummary.count).toBeGreaterThanOrEqual(1);
    expect(shopSummary.reviews.some((review) => review.comment === "Delivered promptly.")).toBe(true);
    await expect(reviews.rateOrder({ ...customer, customerId: crypto.randomUUID() }, reference, { shopRating: 5, riderRating: null, comment: null }, "req_rating_stranger")).rejects.toThrow();

    const report = await payments.getMoneyReport(admin);
    expect(BigInt(report.owedToBusinesses.amount_minor)).toBeGreaterThanOrEqual(500_000n);
    expect(report.totals.today.itemSales).toBeGreaterThanOrEqual(500_000n);

    // Ledger: the item money moved from "held" to the business, and every journal balances.
    const [unbalanced] = await sql<{ n: number }[]>`
      select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(unbalanced?.n).toBe(0);

    // New earnings belong to the order's branch, not the business-wide legacy account.
    const [branch] = await sql<{ id: string }[]>`
      select id from org.vendor_branches where organization_id = ${orgId} order by created_at limit 1`;
    const [branchLedger] = await sql<{ owner_type: string; owner_id: string; balance: bigint }[]>`
      select a.owner_type, a.owner_id, b.balance_minor as balance
      from finance.ledger_accounts a join finance.account_balances b on b.account_id = a.id
      where a.owner_type = 'branch' and a.owner_id = ${branch!.id} and a.purpose = 'sales_payable'`;
    expect(branchLedger).toMatchObject({ owner_type: "branch", owner_id: branch!.id, balance: -500_000n });

    // A business owner cannot withdraw a branch's money just because they own the business.
    const managerUserId = await makeUser("branchmanager");
    const [managerUser] = await sql<{ email: string }[]>`select email::text as email from identity.users where id = ${managerUserId}`;
    const orgs = await import("@/modules/organizations/server");
    await orgs.addBusinessStaff({ ...owner, mfaVerifiedAt: new Date() }, orgId, {
      email: managerUser!.email, role: "branch_manager", branchId: branch!.id,
    }, "req_branch_manager");
    const actorRepo = await import("@/modules/identity/actor-repository");
    const actorBuilder = await import("@/modules/identity/actor");
    const managerActor = actorBuilder.buildActor(await actorRepo.loadActorRows(managerUserId), null);
    const branchOwner = { kind: "branch" as const, organizationId: orgId, branchId: branch!.id };

    await payments.saveWithdrawalPin(managerActor, "258369", null, "req_pin");
    await payments.savePayoutAccount(managerActor, branchOwner, { bankCode: "044", accountNumber: "1234567890" }, "req_bank");

    // Just delivered: the sale is settling for 24 hours and can't be withdrawn yet.
    const settlingNow = await payments.payoutSummary(managerActor, branchOwner);
    expect(settlingNow).toMatchObject({ available: { amount_minor: "0" }, pendingSettlement: { amount_minor: "500000" } });
    await expect(payments.withdraw(managerActor, branchOwner, 100_000n, "258369", "req_settling")).rejects.toThrow(/24-hour settlement/);
    // A day passes (test only: the ledger is append-only, so step around that rule here).
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`
        update finance.ledger_journals j set occurred_at = j.occurred_at - interval '25 hours'
        where j.kind = 'order_fulfilled' and exists (
          select 1 from finance.ledger_entries e join finance.ledger_accounts a on a.id = e.account_id
          where e.journal_id = j.id and a.owner_type = 'branch' and a.owner_id = ${branch!.id})`;
    });
    expect((await payments.payoutSummary(managerActor, branchOwner)).available.amount_minor).toBe("500000");

    await expect(payments.withdraw(owner, branchOwner, 100_000n, "258369", "req_owner_branch_withdraw")).rejects.toThrow();

    // Staff cannot withdraw until the owner explicitly grants that permission.
    const staffUserId = await makeUser("branchstaff");
    const [staffUser] = await sql<{ email: string }[]>`select email::text as email from identity.users where id = ${staffUserId}`;
    await orgs.addBusinessStaff({ ...owner, mfaVerifiedAt: new Date() }, orgId, {
      email: staffUser!.email, role: "staff", branchId: branch!.id,
    }, "req_branch_staff");
    const [staffMember] = await sql<{ id: string }[]>`
      select id from org.organization_members where organization_id = ${orgId} and user_id = ${staffUserId}`;
    let staffActor = actorBuilder.buildActor(await actorRepo.loadActorRows(staffUserId), null);
    await expect(payments.withdraw(staffActor, branchOwner, 100_000n, "482951", "req_staff_denied")).rejects.toThrow();
    await orgs.setBusinessStaffWithdrawalPermission({ ...owner, mfaVerifiedAt: new Date() }, orgId, staffMember!.id, true, "req_staff_permission");
    staffActor = actorBuilder.buildActor(await actorRepo.loadActorRows(staffUserId), null);
    await payments.saveWithdrawalPin(staffActor, "482951", null, "req_staff_pin");
    expect(await payments.withdraw(staffActor, branchOwner, 100_000n, "482951", "req_staff_withdraw")).toBe("paid");
    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(payments.withdraw(staffActor, branchOwner, 100_000n, "000000", `req_staff_bad_pin_${attempt}`)).rejects.toThrow(/incorrect/);
    }
    await expect(payments.withdraw(staffActor, branchOwner, 100_000n, "482951", "req_staff_locked")).rejects.toThrow(/15 minutes/);

    expect(await payments.withdraw(managerActor, branchOwner, 300_000n, "258369", "req_branch_withdraw")).toBe("paid");
    const after = await payments.getBusinessEarnings(owner, orgId);
    expect(after.owed.amount_minor).toBe("100000");
    expect(after.payouts[0]?.amount.amount_minor).toBe("300000");
    const balances = await payments.listBusinessBalances(admin);
    expect(balances.find((b) => b.organizationId === orgId)?.branchOwed.amount_minor).toBe("100000");
    expect((await payments.listWithdrawals(managerActor, branchOwner))[0]?.amount.amount_minor).toBe("300000");
  });

  it("tells an open business page about new paid orders (count and newest), and not about older ones", async () => {
    // Clear what other tests left waiting, so the numbers here are exact.
    for (const o of await orders.listShopOrders(owner, orgId)) if (o.stage === "awaiting_shop") await orders.rejectOrder(branchOperator, orgId, o.reference, "Test clean-up", "req");
    expect(await orders.newShopOrders(owner, orgId)).toEqual({ count: 0, newest: null, newestAt: null });
    const { reference: unpaid } = await orders.placeOrder(customer, (await orders.quoteOrder(customer, checkout(1), "req")).quoteId, checkout(1), "req");
    expect((await orders.newShopOrders(owner, orgId)).count).toBe(0); // not paid: not waiting for the shop
    const first = await placePaid(customer, 1);
    await sql`update commerce.orders set placed_at = now() - interval '1 minute' where reference = ${first.reference}`;
    const second = await placePaid(customer, 1);
    const both = await orders.newShopOrders(owner, orgId);
    expect(both).toMatchObject({ count: 2, newest: second.reference });
    // Accepting the newest leaves the older one waiting: it is the "newest" now, but placed earlier, so no new alert.
    await orders.acceptOrder(branchOperator, orgId, second.reference, 10, "req");
    const after = await orders.newShopOrders(owner, orgId);
    expect(after).toMatchObject({ count: 1, newest: first.reference });
    expect(Date.parse(after.newestAt!)).toBeLessThan(Date.parse(both.newestAt!));
    // Another business can't look.
    await expect(orders.newShopOrders(customer, orgId)).rejects.toThrow();
    await orders.rejectOrder(branchOperator, orgId, first.reference, "Test clean-up", "req");
    await orders.rejectOrder(branchOperator, orgId, second.reference, "Test clean-up", "req").catch(() => undefined);
    void unpaid;
  });

  it("reviews a post-handoff refund and charges the selected branch only after Paystack confirms it", async () => {
    const support = await import("@/modules/support/server");
    const reference = await deliverPaidOrder();
    const ticket = await support.openTicket(customer.userId, {
      topic: "order_issue", message: "The order arrived damaged and some items are missing.", reference,
    }, "req_post_handoff_ticket");
    const context = await payments.getPostHandoffRefundContext(admin, ticket.reference);
    expect(context).toMatchObject({ eligible: true, orderReference: reference, canReview: true });
    expect(BigInt(context!.remainingMinor!)).toBeGreaterThan(100_000n);

    const before = paystack.refunds;
    await expect(payments.decidePostHandoffRefund(admin, ticket.reference, {
      decision: "approve", amount: "999999", costBearer: "business", reason: "This amount exceeds the order payment.",
    }, "req_post_handoff_over_limit")).rejects.toThrow(/remaining refundable balance/);
    expect(paystack.refunds).toBe(before);
    const decision = await payments.decidePostHandoffRefund(admin, ticket.reference, {
      decision: "approve", amount: "1000", costBearer: "business", reason: "The shop packed the wrong items.",
    }, "req_post_handoff_decision");
    expect(decision).toEqual({ decision: "approved", refundStatus: "processing" });
    expect(paystack.refunds).toBe(before + 1);
    expect((await support.getMyTicket(customer.userId, ticket.reference)).messages.some((message) => message.body.includes("approved a refund of"))).toBe(true);
    const duplicateTicket = await support.openTicket(customer.userId, {
      topic: "order_issue", message: "Following up on the same order issue.", reference,
    }, "req_post_handoff_duplicate_ticket");
    await expect(payments.decidePostHandoffRefund(admin, duplicateTicket.reference, {
      decision: "approve", amount: "500", costBearer: "business", reason: "A second claim on the same payment.",
    }, "req_post_handoff_pending_duplicate")).rejects.toThrow(/awaiting confirmation/);
    expect(paystack.refunds).toBe(before + 1);
    const [refund] = await sql<{ id: string; provider_refund_id: string; amount: bigint; branch_id: string; cost_bearer: string; status: string }[]>`
      select r.id, r.provider_refund_id, r.amount_minor as amount, r.branch_id, r.cost_bearer, r.status
      from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id
      join commerce.orders o on o.id = i.order_id where o.reference = ${reference}`;
    expect(refund).toMatchObject({ amount: 100_000n, cost_bearer: "business", status: "processing" });

    const payment = await intentOf(reference);
    const body = JSON.stringify({ event: "refund.processed", data: {
      id: Number(refund!.provider_refund_id), transaction_reference: payment.ref, amount: 100_000,
    } });
    await logistics.handlePaystackWebhook(body, sign(body), "req_post_handoff_processed");
    const [journal] = await sql<{ n: number }[]>`
      select count(*)::int as n from finance.ledger_journals
      where kind = 'post_handoff_business_refund' and reference_id = ${refund!.id}`;
    expect(journal?.n).toBe(1);
    const [branchDebit] = await sql<{ amount: bigint }[]>`
      select e.amount_minor as amount from finance.ledger_entries e
      join finance.ledger_journals j on j.id = e.journal_id
      join finance.ledger_accounts a on a.id = e.account_id
      where j.reference_id = ${refund!.id} and j.kind = 'post_handoff_business_refund'
        and a.owner_type = 'branch' and a.owner_id = ${refund!.branch_id} and a.purpose = 'sales_payable'`;
    expect(branchDebit?.amount).toBe(100_000n);

    const platformReference = await deliverPaidOrder();
    const platformTicket = await support.openTicket(customer.userId, {
      topic: "order_issue", message: "The package was damaged during the trip.", reference: platformReference,
    }, "req_platform_refund_ticket");
    const platformDecision = await payments.decidePostHandoffRefund(admin, platformTicket.reference, {
      decision: "approve", amount: "500", costBearer: "platform", reason: "The rider handling caused the damage.",
    }, "req_platform_refund_decision");
    expect(platformDecision).toEqual({ decision: "approved", refundStatus: "processing" });
    const [platformRefund] = await sql<{ id: string; provider_refund_id: string }[]>`
      select r.id, r.provider_refund_id from finance.refunds r
      join finance.payment_intents i on i.id = r.payment_intent_id
      join commerce.orders o on o.id = i.order_id where o.reference = ${platformReference}`;
    const platformPayment = await intentOf(platformReference);
    const platformBody = JSON.stringify({ event: "refund.processed", data: {
      id: Number(platformRefund!.provider_refund_id), transaction_reference: platformPayment.ref, amount: 50_000,
    } });
    await logistics.handlePaystackWebhook(platformBody, sign(platformBody), "req_platform_refund_processed");
    const [platformExpense] = await sql<{ amount: bigint }[]>`
      select b.balance_minor as amount from finance.ledger_accounts a
      join finance.account_balances b on b.account_id = a.id
      where a.owner_type = 'platform' and a.owner_id is null and a.purpose = 'refund_expense' and a.currency = 'NGN'`;
    expect(platformExpense?.amount).toBe(50_000n);
  });
  it("refunds the customer in full when the business can't do the order", async () => {
    const { reference } = await placePaid(customer, 1);
    const before = paystack.refunds;
    await expect(orders.rejectOrder(branchOperator, orgId, reference, "x", "req")).rejects.toThrow(/why/);
    await orders.rejectOrder(branchOperator, orgId, reference, "Out of stock", "req");
    expect(paystack.refunds).toBe(before + 1);
    const view = await orders.getMyOrder(customer, reference);
    expect(view.stage).toBe("cancelled");
    expect(view.cancelReason).toBe("Out of stock");
    expect(view.refund).toBe("pending");

    const intent = await intentOf(reference);
    const processed = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
    expect((await logistics.handlePaystackWebhook(processed, sign(processed), "req")).status).toBe(200);
    expect((await intentOf(reference)).status).toBe("refunded");
    expect((await orders.getMyOrder(customer, reference)).refund).toBe("done");
  });

  it("lets a customer cancel before acceptance and refunds a confirmed payment", async () => {
    const input = checkout(1);
    const quote = await orders.quoteOrder(customer, input, "req");
    const { reference } = await orders.placeOrder(customer, quote.quoteId, input, "req");
    await pay(reference);
    const before = paystack.refunds;
    await orders.cancelMyOrder(customer, reference, "req");
    const view = await orders.getMyOrder(customer, reference);
    expect(view.stage).toBe("cancelled");
    expect(view.refund).toBe("pending");
    expect(paystack.refunds).toBe(before + 1);
    await expect(orders.cancelMyOrder(customer, reference, "req")).resolves.toBeUndefined();
    expect(paystack.refunds).toBe(before + 1);
  });
  it("records and fully refunds a payment that arrives after an unpaid order was cancelled", async () => {
    const input = checkout(1);
    const quote = await orders.quoteOrder(customer, input, "req");
    const { reference } = await orders.placeOrder(customer, quote.quoteId, input, "req");
    await orders.cancelMyOrder(customer, reference, "req");
    expect((await intentOf(reference)).status).toBe("cancelled");
    const before = paystack.refunds;
    await pay(reference); // paid on the old Paystack page after cancelling
    expect((await intentOf(reference)).status).toBe("successful");
    const view = await orders.getMyOrder(customer, reference);
    expect(view.stage).toBe("cancelled"); // the order is not revived
    expect(view.refund).toBe("pending");
    expect(paystack.refunds).toBe(before + 1);
    const intent = await intentOf(reference);
    const processed = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
    expect((await logistics.handlePaystackWebhook(processed, sign(processed), "req")).status).toBe(200);
    expect((await intentOf(reference)).status).toBe("refunded");
    const [unbalanced] = await sql<{ n: number }[]>`
      select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(unbalanced!.n).toBe(0);
  });

  it("refunds the extra payment in full when an order is paid on two checkout pages", async () => {
    const input = checkout(1);
    const quote = await orders.quoteOrder(customer, input, "req");
    const { reference } = await orders.placeOrder(customer, quote.quoteId, input, "req");
    const first = await intentOf(reference);
    await sql`update finance.payment_intents set expires_at = now() + interval '1 minute' where provider_reference = ${first.ref}`;
    await orders.resumeOrderPayment(customer, reference, "req");
    const second = await intentOf(reference);
    expect(second.ref).not.toBe(first.ref);
    const charge = (i: { ref: string; amount: bigint }) =>
      JSON.stringify({ event: "charge.success", data: { id: txId(), reference: i.ref, amount: Number(i.amount), currency: "NGN", fees: 3000, paid_at: new Date().toISOString() } });
    const before = paystack.refunds;
    const a = charge(second);
    expect((await logistics.handlePaystackWebhook(a, sign(a), "req")).status).toBe(200);
    const b = charge(first);
    expect((await logistics.handlePaystackWebhook(b, sign(b), "req")).status).toBe(200);
    expect(paystack.refunds).toBe(before + 1);
    const view = await orders.getMyOrder(customer, reference);
    expect(view.stage).toBe("awaiting_shop"); // still a normal paid order
    expect(view.refund).not.toBe("pending");
    const [unbalanced] = await sql<{ n: number }[]>`
      select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(unbalanced!.n).toBe(0);
  });

  it("cancels and fully refunds a paid order the shop doesn't accept within 15 minutes", async () => {
    const waiting = await placePaid(customer, 1);
    const recent = await placePaid(customer, 1);
    const accepted = await placePaid(customer, 1);
    await orders.acceptOrder(branchOperator, orgId, accepted.reference, 10, "req");
    const view = await orders.getMyOrder(customer, waiting.reference);
    expect(view.stage).toBe("awaiting_shop");
    expect(view.acceptBy!.getTime() - view.paidAt!.getTime()).toBe(orders.ACCEPT_MINUTES * 60_000);
    // 16 minutes pass for two of them (test only: move the payment time back).
    for (const r of [waiting.reference, accepted.reference]) {
      await sql`update finance.payment_intents i set succeeded_at = now() - interval '16 minutes' from commerce.orders o where o.id = i.order_id and o.reference = ${r}`;
    }
    const before = paystack.refunds;
    expect(await orders.expireUnacceptedOrders("req")).toBe(1);
    expect(paystack.refunds).toBe(before + 1);
    const done = await orders.getMyOrder(customer, waiting.reference);
    expect(done.stage).toBe("cancelled");
    expect(done.refund).toBe("pending");
    expect(done.acceptBy).toBeNull();
    expect((await orders.getMyOrder(customer, recent.reference)).stage).toBe("awaiting_shop"); // still within its 15 minutes
    expect((await orders.getMyOrder(customer, accepted.reference)).stage).toBe("preparing"); // accepted orders are never touched
    const [audited] = await sql<{ n: number }[]>`
      select count(*)::int as n from platform.audit_log l join commerce.orders o on o.id = l.resource_id
      where l.action = 'order.expired_unaccepted' and o.reference = ${waiting.reference}`;
    expect(audited!.n).toBe(1);
    expect(await orders.expireUnacceptedOrders("req")).toBe(0); // running again changes nothing
    expect(paystack.refunds).toBe(before + 1);
    await expect(orders.acceptOrder(branchOperator, orgId, waiting.reference, 10, "req")).rejects.toThrow(); // too late to accept
  });

  it("lets staff cancel and refund an overdue paid order, once, with a reason and fresh MFA", async () => {
    const overdue = await placePaid(customer, 1);
    const early = await placePaid(customer, 1);
    const accepted = await placePaid(customer, 1);
    await orders.acceptOrder(branchOperator, orgId, accepted.reference, 10, "req");
    for (const r of [overdue.reference, accepted.reference]) {
      await sql`update finance.payment_intents i set succeeded_at = now() - interval '20 minutes' from commerce.orders o where o.id = i.order_id and o.reference = ${r}`;
    }
    const listed = await orders.listOrdersForOps(admin, "open");
    expect(listed.find((o) => o.reference === overdue.reference)?.overdue).toBe(true);
    expect(listed.find((o) => o.reference === early.reference)?.overdue).toBe(false);
    const before = paystack.refunds;
    // Not allowed: no reason, stale MFA, the shop's own owner, an agent without refund permission.
    await expect(orders.cancelOverdueOrderAsAdmin(admin, overdue.reference, " ", "req")).rejects.toThrow(/reason/);
    await expect(orders.cancelOverdueOrderAsAdmin({ ...admin, mfaVerifiedAt: new Date(Date.now() - 60 * 60_000) }, overdue.reference, "Shop unreachable", "req")).rejects.toThrow(/authenticator/);
    await expect(orders.cancelOverdueOrderAsAdmin({ ...owner, mfaVerifiedAt: new Date() }, overdue.reference, "Shop unreachable", "req")).rejects.toThrow();
    await expect(orders.cancelOverdueOrderAsAdmin({ ...admin, platformRoles: [{ role: "ops_agent", cityIds: null }] }, overdue.reference, "Shop unreachable", "req")).rejects.toThrow();
    // Not overdue yet, or already accepted: refused.
    await expect(orders.cancelOverdueOrderAsAdmin(admin, early.reference, "Shop unreachable", "req")).rejects.toThrow(/still has time/);
    await expect(orders.cancelOverdueOrderAsAdmin(admin, accepted.reference, "Shop unreachable", "req")).rejects.toThrow(/accepted/);
    expect(paystack.refunds).toBe(before);

    expect(await orders.cancelOverdueOrderAsAdmin(admin, overdue.reference, "Shop unreachable by phone", "req_admin_cancel")).toBe("cancelled");
    expect(paystack.refunds).toBe(before + 1);
    expect(await orders.cancelOverdueOrderAsAdmin(admin, overdue.reference, "Shop unreachable by phone", "req_admin_cancel_again")).toBe("already_cancelled");
    expect(await orders.expireUnacceptedOrders("req")).toBe(0); // the automatic deadline doesn't refund it again
    expect(paystack.refunds).toBe(before + 1);
    const view = await orders.getMyOrder(customer, overdue.reference);
    expect(view.stage).toBe("cancelled");
    expect(view.refund).toBe("pending");
    const [audit] = await sql<{ actor_id: string; reason: string }[]>`
      select l.actor_id, l.reason from platform.audit_log l join commerce.orders o on o.id = l.resource_id
      where l.action = 'order.cancelled_by_admin' and o.reference = ${overdue.reference}`;
    expect(audit).toMatchObject({ actor_id: admin.userId, reason: "Shop unreachable by phone" });
    const [refund] = await sql<{ id: string; provider_refund_id: string; requested_by: string; amount: bigint; status: string }[]>`
      select r.id, r.provider_refund_id, r.requested_by, r.amount_minor as amount, r.status from finance.refunds r
      join finance.payment_intents i on i.id = r.payment_intent_id join commerce.orders o on o.id = i.order_id
      where o.reference = ${overdue.reference}`;
    expect(refund).toMatchObject({ requested_by: admin.userId, status: "processing" });

    // Once Paystack confirms, it shows under completed refunds with who asked and the history.
    expect((await payments.listCompletedRefunds(admin)).some((r) => r.id === refund!.id)).toBe(false);
    const payment = await intentOf(overdue.reference);
    const body = JSON.stringify({ event: "refund.processed", data: { id: Number(refund!.provider_refund_id), transaction_reference: payment.ref, amount: Number(refund!.amount) } });
    expect((await logistics.handlePaystackWebhook(body, sign(body), "req_admin_cancel_processed")).status).toBe(200);
    const completed = (await payments.listCompletedRefunds(admin)).find((r) => r.id === refund!.id);
    expect(completed).toMatchObject({ forReference: overdue.reference, kind: "order", providerRefundId: refund!.provider_refund_id, attempts: 1 });
    expect(completed!.completedAt).not.toBeNull();
    expect(completed!.reason).toContain("Shop unreachable by phone");
    expect(completed!.history.map((h) => h.action)).toContain("order.cancelled_by_admin");
    await expect(payments.listCompletedRefunds(customer)).rejects.toThrow();
  });

  it("lets staff cancel and refund an accepted order before handover, once, with a reason and fresh MFA", async () => {
    const preparing = await placePaid(customer, 1);
    const waiting = await placePaid(customer, 1);
    await orders.acceptOrder(branchOperator, orgId, preparing.reference, 10, "req");
    const before = paystack.refunds;
    // Not allowed: no reason, stale MFA, the shop's own owner, an agent without refund permission, an order not yet accepted.
    await expect(orders.cancelAcceptedOrderAsAdmin(admin, preparing.reference, " ", "req")).rejects.toThrow(/reason/);
    await expect(orders.cancelAcceptedOrderAsAdmin({ ...admin, mfaVerifiedAt: new Date(Date.now() - 60 * 60_000) }, preparing.reference, "Shop unreachable", "req")).rejects.toThrow(/authenticator/);
    await expect(orders.cancelAcceptedOrderAsAdmin({ ...owner, mfaVerifiedAt: new Date() }, preparing.reference, "Shop unreachable", "req")).rejects.toThrow();
    await expect(orders.cancelAcceptedOrderAsAdmin({ ...admin, platformRoles: [{ role: "ops_agent", cityIds: null }] }, preparing.reference, "Shop unreachable", "req")).rejects.toThrow();
    await expect(orders.cancelAcceptedOrderAsAdmin(admin, waiting.reference, "Shop unreachable", "req")).rejects.toThrow(/hasn't accepted/);
    expect(paystack.refunds).toBe(before);

    expect(await orders.cancelAcceptedOrderAsAdmin(admin, preparing.reference, "Item no longer available", "req_cancel_accepted")).toBe("cancelled");
    expect(paystack.refunds).toBe(before + 1);
    expect(await orders.cancelAcceptedOrderAsAdmin(admin, preparing.reference, "Item no longer available", "req_cancel_accepted_again")).toBe("already_cancelled");
    expect(paystack.refunds).toBe(before + 1);
    const view = await orders.getMyOrder(customer, preparing.reference);
    expect(view.stage).toBe("cancelled");
    expect(view.refund).toBe("pending");
    const [audit] = await sql<{ actor_id: string; reason: string }[]>`
      select l.actor_id, l.reason from platform.audit_log l join commerce.orders o on o.id = l.resource_id
      where l.action = 'order.cancelled_by_admin' and o.reference = ${preparing.reference}`;
    expect(audit).toMatchObject({ actor_id: admin.userId, reason: "Item no longer available" });
    const [refund] = await sql<{ requested_by: string; status: string; amount: bigint; total: bigint }[]>`
      select r.requested_by, r.status, r.amount_minor as amount, i.amount_minor as total from finance.refunds r
      join finance.payment_intents i on i.id = r.payment_intent_id join commerce.orders o on o.id = i.order_id
      where o.reference = ${preparing.reference}`;
    expect(refund).toMatchObject({ requested_by: admin.userId, status: "processing" });
    expect(refund!.amount).toBe(refund!.total); // in full
  });

  it("lets staff find any order or delivery and see everything about it, within their cities and permissions", async () => {
    const ops = await import("@/modules/operations/server");
    const orderRef = await deliverPaidOrder();
    const [link] = await sql<{ delivery: string; payment: string; email: string; city_id: string; rider_user: string }[]>`
      select d.reference as delivery, i.provider_reference as payment, u.email::text as email, d.city_id, du.user_id as rider_user
      from commerce.orders o join commerce.fulfillments f on f.order_id = o.id join logistics.deliveries d on d.fulfillment_id = f.id
      join finance.payment_intents i on i.order_id = o.id join identity.customers c on c.id = o.customer_id join identity.users u on u.id = c.user_id
      join fleet.drivers du on du.id = d.assigned_driver_id
      where o.reference = ${orderRef}`;
    // Found by order, delivery or payment reference, and by the customer's email.
    for (const q of [orderRef.toLowerCase(), link!.delivery, link!.payment, link!.email]) {
      const hits = await ops.searchOrdersAndDeliveries(admin, q);
      expect(hits.map((h) => h.reference)).toEqual(expect.arrayContaining(q === link!.delivery ? [link!.delivery] : [orderRef]));
    }
    expect(await ops.searchOrdersAndDeliveries(admin, "ab")).toEqual([]); // too short
    expect(await ops.searchOrdersAndDeliveries(admin, "%_%")).toEqual([]); // wildcards are literal

    const order = await ops.getOrderForOps(admin, orderRef);
    expect(order).toMatchObject({ reference: orderRef, delivery: { reference: link!.delivery }, contactsShown: true });
    expect(order.items).toHaveLength(1);
    expect(order.payments[0]).toMatchObject({ reference: link!.payment, status: "successful" });
    expect(order.timeline.map((t) => t.what)).toEqual(expect.arrayContaining(["Order: confirmed", "Payment: successful"]));
    const delivery = await ops.getDeliveryForOps(admin, link!.delivery);
    expect(delivery).toMatchObject({ orderReference: orderRef, status: "delivered", canReadChat: true });
    expect(delivery.stops.map((st) => st.kind)).toEqual(["pickup", "dropoff"]);
    expect(delivery.rider?.name).toBeTruthy();
    expect(delivery.proof).not.toBeNull();

    // Finance staff see it but not phone numbers or chats; staff for another city and customers see nothing.
    const finance: Actor = { ...admin, userId: crypto.randomUUID(), platformRoles: [{ role: "finance_admin", cityIds: null }] };
    const fd = await ops.getDeliveryForOps(finance, link!.delivery);
    expect(fd.contactsShown).toBe(false);
    expect(fd.canReadChat).toBe(false);
    expect(fd.stops.every((st) => st.phone === null)).toBe(true);
    expect((await ops.getOrderForOps(finance, orderRef)).customer.email).toBeNull();
    await expect(ops.readDeliveryChatForOps(finance, link!.delivery, "Checking a complaint", "req")).rejects.toThrow();
    const elsewhere: Actor = { ...admin, userId: crypto.randomUUID(), platformRoles: [{ role: "ops_agent", cityIds: [crypto.randomUUID()] }] };
    await expect(ops.getOrderForOps(elsewhere, orderRef)).rejects.toThrow();
    await expect(ops.getDeliveryForOps(elsewhere, link!.delivery)).rejects.toThrow();
    expect(await ops.searchOrdersAndDeliveries(elsewhere, orderRef)).toEqual([]);
    await expect(ops.searchOrdersAndDeliveries(customer, orderRef)).rejects.toThrow();

    // Reading the chat is recorded with who and why.
    await sql`insert into logistics.delivery_chat_messages (delivery_id, chat_session_id, sender_user_id, body)
              select d.id, d.chat_session_id, ${link!.rider_user}, 'I am at the gate' from logistics.deliveries d where d.reference = ${link!.delivery}`;
    const agent: Actor = { ...admin, userId: admin.userId, platformRoles: [{ role: "support_agent", cityIds: null }] };
    const chat = await ops.readDeliveryChatForOps(agent, link!.delivery, "Customer complaint ST-1", "req");
    expect(chat).toEqual([expect.objectContaining({ role: "rider", body: "I am at the gate" })]);
    const [audit] = await sql<{ reason: string }[]>`
      select a.reason from platform.audit_log a join logistics.deliveries d on d.id = a.resource_id
      where a.action = 'delivery.chat_viewed' and d.reference = ${link!.delivery}`;
    expect(audit?.reason).toBe("Customer complaint ST-1");
  });

  it("shows admins shop orders in progress, read-only and only to staff", async () => {
    const paid = await placePaid(customer, 1);
    const quote = await orders.quoteOrder(customer, checkout(1), "req");
    const { reference: unpaid } = await orders.placeOrder(customer, quote.quoteId, checkout(1), "req");
    const open = await orders.listOrdersForOps(admin, "open");
    const mine = open.find((o) => o.reference === paid.reference);
    expect(mine).toMatchObject({ status: "pending", payment: "paid", needsAttention: null });
    expect(mine!.acceptBy).toBeInstanceOf(Date);
    expect(open.map((o) => o.reference)).not.toContain(unpaid); // unpaid orders aren't the shop's problem yet
    expect((await orders.listOrdersForOps(admin, "today")).map((o) => o.reference)).toEqual(expect.arrayContaining([paid.reference, unpaid]));
    await expect(orders.listOrdersForOps(customer, "open")).rejects.toThrow();
    await expect(orders.listOrdersForOps(branchOperator, "open")).rejects.toThrow();
  });

  it("lets the business cancel an accepted order and refund the customer", async () => {
    const { reference } = await placePaid(customer, 1);
    await orders.acceptOrder(branchOperator, orgId, reference, 10, "req");
    const before = paystack.refunds;
    await orders.rejectOrder(branchOperator, orgId, reference, "Kitchen equipment failed", "req");
    const view = await orders.getMyOrder(customer, reference);
    expect(view.stage).toBe("cancelled");
    expect(view.refund).toBe("pending");
    expect(paystack.refunds).toBe(before + 1);
  });

  it("lets the business cancel a ready pickup order and refund the customer", async () => {
    const shop = (await catalog.getShop(slug))!;
    const input = checkout(1, { branchId: shop.branches[0]!.id, fulfillmentMethod: "pickup", line1: "2 Bodija Road", area: "Bodija", landmark: "Collect at shop", latitude: BODIJA.latitude, longitude: BODIJA.longitude, accuracyM: 15 });
    const quote = await orders.quoteOrder(customer, input, "req");
    const { reference } = await orders.placeOrder(customer, quote.quoteId, input, "req");
    await pay(reference);
    await orders.acceptOrder(branchOperator, orgId, reference, 10, "req");
    await orders.markOrderReady(branchOperator, orgId, reference, "req");
    const before = paystack.refunds;
    await orders.rejectOrder(branchOperator, orgId, reference, "Customer cannot collect", "req");
    const view = await orders.getMyOrder(customer, reference);
    expect(view.stage).toBe("cancelled");
    expect(view.refund).toBe("pending");
    expect(paystack.refunds).toBe(before + 1);
  });
  it("lets the assigned branch decline a cancellation request when preparation has started", async () => {
    const { reference } = await placePaid(customer, 1);
    await orders.acceptOrder(branchOperator, orgId, reference, 20, "req");
    await orders.requestMyOrderCancellation(customer, reference, "I no longer need this order", "req");
    const requests = await orders.listShopCancellationRequests(branchOperator, orgId);
    const request = requests.find((item) => item.orderReference === reference);
    expect(request).toBeDefined();
    await orders.decideOrderCancellationRequest(branchOperator, orgId, request!.id, "decline", "Preparation has already started", "req");
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("preparing");
    expect(await orders.getMyOrderCancellationRequest(customer, reference)).toMatchObject({ status: "declined", businessReason: "Preparation has already started" });
  });

  it("lets the assigned branch approve a cancellation request and refund the customer", async () => {
    const { reference } = await placePaid(customer, 1);
    await orders.acceptOrder(branchOperator, orgId, reference, 20, "req");
    await orders.requestMyOrderCancellation(customer, reference, "I no longer need this order", "req");
    const request = (await orders.listShopCancellationRequests(branchOperator, orgId)).find((item) => item.orderReference === reference)!;
    const before = paystack.refunds;
    await orders.decideOrderCancellationRequest(branchOperator, orgId, request.id, "approve", "Preparation has not started", "req");
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("cancelled");
    expect(paystack.refunds).toBe(before + 1);
    expect(await orders.getMyOrderCancellationRequest(customer, reference)).toMatchObject({ status: "approved", businessReason: "Preparation has not started" });
  });
  it("automatically refunds a shop order paid after it was cancelled", async () => {
    const input = checkout(1);
    const quote = await orders.quoteOrder(customer, input, "req");
    const { reference } = await orders.placeOrder(customer, quote.quoteId, input, "req");

    // The shop cancels while the checkout is still unpaid.
    await orders.rejectOrder(branchOperator, orgId, reference, "Out of stock", "req");
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("cancelled");
    expect((await intentOf(reference)).status).toBe("cancelled");

    const before = paystack.refunds;
    const body = await pay(reference); // Paystack reports success after cancellation.
    expect(paystack.refunds).toBe(before + 1);
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("cancelled");
    expect((await orders.getMyOrder(customer, reference)).refund).toBe("pending");

    const [refund] = await sql<{ amount: bigint; status: string }[]>
      `select r.amount_minor as amount, r.status
       from finance.refunds r
       join finance.payment_intents i on i.id = r.payment_intent_id
       join commerce.orders o on o.id = i.order_id
       where o.reference = ${reference}`;
    expect(refund?.amount).toBe(BigInt(quote.total.amount_minor));
    expect(refund?.status).toBe("processing");

    // Replaying the same successful-payment webhook must not create another refund.
    expect((await logistics.handlePaystackWebhook(body, sign(body), "req")).status).toBe(200);
    expect(paystack.refunds).toBe(before + 1);
  });
  it("refunds when the order's delivery is cancelled before pickup", async () => {
    const { reference } = await placePaid(customer, 1);
    await orders.acceptOrder(branchOperator, orgId, reference, 10, "req");
    const { deliveryReference } = await orders.markOrderReady(branchOperator, orgId, reference, "req");
    if (!deliveryReference) throw new Error("Expected a delivery reference for a delivery order.");
    const before = paystack.refunds;
    await logistics.opsCancelDelivery(admin, deliveryReference, "Shop closed early", "req");
    expect(paystack.refunds).toBe(before + 1);
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("cancelled");
  });

  it("tells the customer when the business cancels their order's delivery", async () => {
    const buyer = await makeCustomer();
    await sql`insert into engagement.push_subscriptions (user_id, endpoint, p256dh, auth)
              values (${buyer.userId}, ${"https://push.example/" + crypto.randomUUID()}, ${"p".repeat(60)}, ${"a".repeat(20)})`;
    const { reference } = await placePaid(buyer, 1);
    await orders.acceptOrder(branchOperator, orgId, reference, 10, "req");
    const { deliveryReference } = await orders.markOrderReady(branchOperator, orgId, reference, "req");
    if (!deliveryReference) throw new Error("Expected a delivery reference for a delivery order.");
    await logistics.cancelDelivery(branchOperator, orgId, deliveryReference, "req");
    expect((await orders.getMyOrder(buyer, reference)).stage).toBe("cancelled");
    const [told] = await sql<{ n: number }[]>`
      select count(*)::int as n from engagement.notifications
      where template_code = 'delivery.cancelled' and recipient_user_id = ${buyer.userId}`;
    expect(told?.n).toBe(1);
  });

  it("keeps each customer's orders private", async () => {
    const { reference } = await placePaid(customer, 1);
    const stranger = await makeCustomer();
    await expect(orders.getMyOrder(stranger, reference)).rejects.toThrow();
    expect(await orders.listMyOrders(stranger)).toHaveLength(0);
    expect((await orders.listMyOrders(customer)).map((o) => o.reference)).toContain(reference);
  });

  it("lets the customer choose the branch when a shop has several", async () => {
    const orgs = await import("@/modules/organizations/server");
    // One branch: no choice needed.
    expect((await catalog.getShop(slug))!.branches).toHaveLength(1);
    expect((await orders.quoteOrder(customer, checkout(1), "req")).branchName).toBe("Bodija");

    // A second branch in Dugbe: now the customer must choose.
    await orgs.addBranch(owner, orgId, { branchName: "Dugbe", cityId: ibadanId, line1: "1 Dugbe Road", area: "Dugbe", landmark: "By the market", phone: "+2348031236666", latitude: 7.389, longitude: 3.8915, accuracyM: 10 }, "req");
    const branches = (await catalog.getShop(slug))!.branches;
    expect(branches.map((b) => b.name)).toEqual(["Bodija", "Dugbe"]);
    const dugbe = branches.find((b) => b.name === "Dugbe")!.id;
    const bodija = branches.find((b) => b.name === "Bodija")!.id;
    await expect(orders.quoteOrder(customer, checkout(1), "req")).rejects.toThrow(/Choose which branch/);
    await expect(orders.quoteOrder(customer, checkout(1, { branchId: crypto.randomUUID() }), "req")).rejects.toThrow(/Choose which branch/);
    expect((await orders.quoteOrder(customer, checkout(1, { branchId: bodija }), "req")).branchName).toBe("Bodija");

    const input = checkout(1, { branchId: dugbe });
    const quote = await orders.quoteOrder(customer, input, "req");
    expect(quote.branchName).toBe("Dugbe");
    await expect(orders.placeOrder(customer, quote.quoteId, { ...input, branchId: bodija }, "req")).rejects.toThrow(/changed/); // the price was for Dugbe
    const { reference } = await orders.placeOrder(customer, quote.quoteId, input, "req");
    await pay(reference);
    expect((await orders.listShopOrders(owner, orgId)).find((o) => o.reference === reference)?.branchName).toBe("Dugbe");

    // A branch manager signs in with their own account and sees/acts only on assigned branch orders.
    const staffUserId = await makeUser("branchstaff");
    const [membership] = await sql<{ id: string }[]>`
      insert into org.organization_members (organization_id, user_id, role_code, all_branches, status)
      values (${orgId}, ${staffUserId}, 'branch_manager', false, 'active') returning id`;
    await sql`insert into org.member_branch_scopes (member_id, branch_id) values (${membership!.id}, ${dugbe})`;
    const branchStaff: Actor = { userId: staffUserId, platformRoles: [], memberships: [{ organizationId: orgId, role: "branch_manager", branchIds: [dugbe] }], driverId: null, customerId: null, mfaVerifiedAt: null };
    const otherInput = checkout(1, { branchId: bodija });
    const otherQuote = await orders.quoteOrder(customer, otherInput, "req");
    const { reference: otherReference } = await orders.placeOrder(customer, otherQuote.quoteId, otherInput, "req");
    await pay(otherReference);
    const staffOrders = await orders.listShopOrders(branchStaff, orgId);
    expect(staffOrders.map((o) => o.reference)).toContain(reference);
    expect(staffOrders.map((o) => o.reference)).not.toContain(otherReference);
    expect(await orders.countNewShopOrders(branchStaff, orgId)).toBe(1);
    expect((await orders.newShopOrders(branchStaff, orgId)).count).toBe(1);
    await expect(orders.acceptOrder(branchStaff, orgId, otherReference, 10, "req")).rejects.toThrow();
    await expect(orders.acceptOrder(owner, orgId, reference, 10, "req")).rejects.toThrow();
    await orders.acceptOrder(branchStaff, orgId, reference, 10, "req");
    const { deliveryReference } = await orders.markOrderReady(branchStaff, orgId, reference, "req");
    if (!deliveryReference) throw new Error("Expected a delivery reference for a delivery order.");
    const delivery = await logistics.getOrganizationDelivery(owner, orgId, deliveryReference);
    expect(delivery.branchName).toBe("Dugbe");
    expect(delivery.stops.find((x) => x.kind === "pickup")?.line1).toBe("1 Dugbe Road");
  });

  it("cancels orders never paid for after an hour, but keeps a last-minute payment", async () => {
    const age = (reference: string) => sql`update commerce.orders set placed_at = now() - interval '2 hours' where reference = ${reference}`;
    const place = async () => {
      const input = checkout(1, { branchId: (await catalog.getShop(slug))!.branches[0]!.id });
      const quote = await orders.quoteOrder(customer, input, "req");
      return (await orders.placeOrder(customer, quote.quoteId, input, "req")).reference;
    };
    const unpaid = await place();
    const paidLate = await place();
    const paystackDown = await place();
    const recent = await place();
    for (const r of [unpaid, paidLate, paystackDown]) await age(r);
    const late = await intentOf(paidLate);
    verifyAnswers.set(late.ref, { id: txId(), status: "success", reference: late.ref, amount: Number(late.amount), currency: "NGN", fees: 3000, paid_at: new Date().toISOString() });
    verifyAnswers.set((await intentOf(paystackDown)).ref, "down");

    expect(await orders.expireUnpaidOrders("req")).toBeGreaterThanOrEqual(1);
    expect((await orders.getMyOrder(customer, unpaid)).stage).toBe("cancelled");
    expect((await orders.getMyOrder(customer, unpaid)).cancelReason).toMatch(/Not paid within 60 minutes/);
    expect((await intentOf(unpaid)).status).toBe("cancelled");
    expect((await orders.getMyOrder(customer, paidLate)).stage).toBe("awaiting_shop"); // the late payment was recorded, not lost
    expect((await orders.getMyOrder(customer, paystackDown)).stage).toBe("awaiting_payment"); // can't check: wait
    expect((await orders.getMyOrder(customer, recent)).stage).toBe("awaiting_payment"); // still inside the hour
  });

  it("refunds the items (not the delivery) when an order comes back undelivered", async () => {
    const input = checkout(2, { branchId: (await catalog.getShop(slug))!.branches[0]!.id });
    const quote = await orders.quoteOrder(customer, input, "req");
    const { reference } = await orders.placeOrder(customer, quote.quoteId, input, "req");
    await pay(reference);
    await orders.acceptOrder(branchOperator, orgId, reference, 10, "req");
    const { deliveryReference } = await orders.markOrderReady(branchOperator, orgId, reference, "req");
    if (!deliveryReference) throw new Error("Expected a delivery reference for a delivery order.");
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    await logistics.acceptJob(rider, deliveryReference, "req");
    const { pickupCode } = await logistics.getOrganizationDelivery(owner, orgId, deliveryReference);
    await logistics.arriveAtPickup(rider, deliveryReference, "req");
    await logistics.confirmPickup(rider, deliveryReference, pickupCode!, "req");

    await logistics.reportCantDeliver(rider, deliveryReference, { reason: "refused", calls: 0, note: null }, "req");
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("rider_waiting");
    expect((await orders.getMyOrder(customer, reference)).deliveryCode).toBeTruthy(); // the customer can still take it
    await logistics.startReturn(rider, deliveryReference, "req"); // refused: no wait
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("returning");

    const before = paystack.refunds;
    await logistics.confirmReturn(rider, deliveryReference, pickupCode!, "req");
    expect(paystack.refunds).toBe(before + 1);
    const view = await orders.getMyOrder(customer, reference);
    expect(view.stage).toBe("cancelled");
    expect(view.cancelReason).toMatch(/refused/);
    const [refund] = await sql<{ amount: bigint }[]>`
      select r.amount_minor as amount from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id
      join commerce.orders o on o.id = i.order_id where o.reference = ${reference}`;
    expect(refund?.amount).toBe(BigInt(quote.subtotal.amount_minor)); // the items only, not the delivery

    // Paystack finishes the refund: the payment is partly refunded and the books still balance.
    const intent = await intentOf(reference);
    const processed = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(refund!.amount) } });
    expect((await logistics.handlePaystackWebhook(processed, sign(processed), "req")).status).toBe(200);
    expect((await intentOf(reference)).status).toBe("partially_refunded");
    const [unbalanced] = await sql<{ n: number }[]>`
      select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(unbalanced?.n).toBe(0);
    await logistics.setRiderOnline(rider, false, "req");
  });

  it("takes a commission from the shop and a service fee from the customer; riders' pay is untouched", async () => {
    const pricing = await import("@/modules/pricing/server");
    const branchId = (await catalog.getShop(slug))!.branches[0]!.id; // the shop has two branches by now
    const basket = (quantity: number) => checkout(quantity, { branchId });
    const prices = { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: null, expressSurchargeMinor: null, largeSurchargeMinor: null, bulkySurchargeMinor: null };
    const commissionEarned = async () =>
      (await sql<{ total: bigint }[]>`
        select coalesce(sum(-b.balance_minor), 0)::bigint as total from finance.account_balances b join finance.ledger_accounts a on a.id = b.account_id
        where a.owner_type = 'platform' and a.purpose = 'shop_commission'`)[0]!.total;
    try {
      // Only an admin sets the rate, and not a silly one.
      await expect(payments.saveShopCommission(owner, 1000, "req")).rejects.toThrow();
      await expect(payments.saveShopCommission(admin, 9000, "req")).rejects.toThrow(/percentage/);
      await payments.saveShopCommission(admin, 1000, "req"); // 10%
      await pricing.savePriceSettings(admin, ibadanId, { ...prices, serviceFeeMinor: 10_000n }, "req"); // N100 per order

      const plain = await orders.quoteOrder(customer, basket(2), "req");
      expect(plain.subtotal.amount_minor).toBe("500000");
      expect(plain.serviceFee.amount_minor).toBe("10000"); // its own line
      expect(BigInt(plain.total.amount_minor)).toBe(500_000n + BigInt(plain.delivery.amount_minor) + 10_000n);

      // The rate is fixed when the customer is quoted: raising it afterwards doesn't touch this order.
      await payments.saveShopCommission(admin, 2000, "req");
      const { reference } = await orders.placeOrder(customer, plain.quoteId, basket(2), "req");
      await pay(reference);
      const shopView = (await orders.listShopOrders(owner, orgId)).find((o) => o.reference === reference)!;
      expect(shopView.commission.amount_minor).toBe("50000"); // 10% of N5,000
      expect(shopView.shopReceives.amount_minor).toBe("450000");
      const customerView = await orders.getMyOrder(customer, reference);
      expect(customerView.serviceFee.amount_minor).toBe("10000");
      expect(customerView.delivery.amount_minor).toBe(plain.delivery.amount_minor);

      await orders.acceptOrder(branchOperator, orgId, reference, 10, "req");
      const { deliveryReference } = await orders.markOrderReady(branchOperator, orgId, reference, "req");
      if (!deliveryReference) throw new Error("Expected a delivery reference for a delivery order.");
      const [d] = await sql<{ fee: bigint; rider_pay: bigint }[]>`select fee_minor as fee, rider_pay_minor as rider_pay from logistics.deliveries where reference = ${deliveryReference}`;
      expect(d!.fee).toBe(BigInt(plain.delivery.amount_minor) + 10_000n); // Deliverr earns the delivery fee and the service fee
      expect(d!.rider_pay).toBe((BigInt(plain.delivery.amount_minor) * 8000n) / 10_000n); // 80% of the delivery fee alone

      const owedBefore = BigInt((await payments.getBusinessEarnings(owner, orgId)).owed.amount_minor);
      const earnedBefore = await commissionEarned();
      expect((await payments.getBusinessEarnings(owner, orgId)).commissionPercent).toBe(20);
      await sql`update fleet.driver_availability set state = 'offline'`;
      const rider = await makeRider();
      await logistics.setRiderOnline(rider, true, "req");
      await logistics.acceptJob(rider, deliveryReference, "req");
      const { pickupCode } = await logistics.getOrganizationDelivery(owner, orgId, deliveryReference);
      await logistics.arriveAtPickup(rider, deliveryReference, "req");
    await logistics.confirmPickup(rider, deliveryReference, pickupCode!, "req");
      await logistics.confirmDropoff(rider, deliveryReference, await dropoffCodeOf(deliveryReference), "req");
      await logistics.setRiderOnline(rider, false, "req");

      // Delivered: the shop is owed its items less 10%, and Deliverr has earned that 10%.
      const earnings = await payments.getBusinessEarnings(owner, orgId);
      expect(BigInt(earnings.owed.amount_minor) - owedBefore).toBe(450_000n);
      expect(earnings.sales.find((x) => x.reference === reference)?.items.amount_minor).toBe("450000");
      expect((await commissionEarned()) - earnedBefore).toBe(50_000n);
      const report = await payments.getMoneyReport(admin);
      expect(report.totals.today.commission).toBeGreaterThanOrEqual(50_000n);
      expect(report.totals.today.kept).toBe(report.totals.today.fees - report.totals.today.riderPay + report.totals.today.commission);
      const [unbalanced] = await sql<{ n: number }[]>`
        select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
      expect(unbalanced?.n).toBe(0);
    } finally {
      await payments.saveShopCommission(admin, 0, "req");
      await pricing.savePriceSettings(admin, ibadanId, prices, "req");
    }
    expect((await orders.quoteOrder(customer, basket(1), "req")).serviceFee.amount_minor).toBe("0");
  });
  it("gives one shop its own commission rate, fixed per order like the main rate", async () => {
    const quotedBps = async (quoteId: string) =>
      (await sql<{ bps: number }[]>`select (breakdown ->> 'commissionBps')::int as bps from pricing.price_quotes where id = ${quoteId}`)[0]!.bps;
    const branchId = (await catalog.getShop(slug))!.branches[0]!.id;
    const basket = (quantity: number) => checkout(quantity, { branchId });
    try {
      await payments.saveShopCommission(admin, 1000, "req"); // main rate 10%
      const manager: Actor = { ...admin, platformRoles: [{ role: "ops_manager", cityIds: null }] };
      await expect(payments.setShopCommission(manager, orgId, 500, "Launch partner", "req")).rejects.toThrow();
      await expect(payments.setShopCommission(owner, orgId, 500, "Launch partner", "req")).rejects.toThrow();
      await expect(payments.setShopCommission({ ...admin, mfaVerifiedAt: null }, orgId, 500, "Launch partner", "req")).rejects.toThrow(/authenticator/);
      await expect(payments.setShopCommission(admin, orgId, 500, "", "req")).rejects.toThrow(/reason/);
      await expect(payments.setShopCommission(admin, orgId, 9000, "Launch partner", "req")).rejects.toThrow(/percentage/);

      const before = await orders.quoteOrder(customer, basket(1), "req");
      expect(await quotedBps(before.quoteId)).toBe(1000);
      await payments.setShopCommission(admin, orgId, 500, "Launch partner, 5% for 3 months", "req");
      expect(await payments.shopCommissionBps(undefined, orgId)).toBe(500);
      expect(await payments.shopCommissionBps()).toBe(1000); // other shops unchanged
      expect((await payments.listShopCommissions(admin)).overrides).toEqual([expect.objectContaining({ organizationId: orgId, bps: 500 })]);
      expect((await payments.getBusinessEarnings(owner, orgId)).commissionPercent).toBe(5);

      // An order quoted before keeps 10%; one quoted now gets 5%, and keeps it after the rate is put back.
      const { reference: oldRef } = await orders.placeOrder(customer, before.quoteId, basket(1), "req");
      await pay(oldRef);
      const now = await orders.quoteOrder(customer, basket(2), "req");
      expect(await quotedBps(now.quoteId)).toBe(500);
      const { reference } = await orders.placeOrder(customer, now.quoteId, basket(2), "req");
      await pay(reference);
      await payments.setShopCommission(admin, orgId, 700, "Renegotiated to 7%", "req");
      await payments.setShopCommission(admin, orgId, null, "Partner period ended", "req");
      expect(await payments.shopCommissionBps(undefined, orgId)).toBe(1000);
      expect((await payments.listShopCommissions(admin)).overrides).toEqual([]);
      const shopOrders = await orders.listShopOrders(owner, orgId);
      expect(shopOrders.find((o) => o.reference === oldRef)?.commission.amount_minor).toBe("25000"); // 10% of N2,500
      expect(shopOrders.find((o) => o.reference === reference)?.commission.amount_minor).toBe("25000"); // 5% of N5,000
      expect(await quotedBps((await orders.quoteOrder(customer, basket(1), "req")).quoteId)).toBe(1000);

      const history = await sql<{ bps: number; closed: boolean }[]>`
        select marketplace_commission_bps as bps, effective_to is not null as closed from finance.commission_agreements where organization_id = ${orgId} order by effective_from`;
      expect(history).toEqual([{ bps: 500, closed: true }, { bps: 700, closed: true }]); // kept, not deleted
      const audits = await sql<{ action: string; reason: string }[]>`
        select action, reason from platform.audit_log where resource_id = ${orgId} and action like 'fees.shop_commission_%' order by occurred_at`;
      expect(audits.map((a) => a.action)).toEqual(["fees.shop_commission_set", "fees.shop_commission_set", "fees.shop_commission_reset"]);
      for (const r of [oldRef, reference]) await orders.rejectOrder(branchOperator, orgId, r, "Test clean-up", "req");
    } finally {
      await payments.setShopCommission(admin, orgId, null, "Test clean-up", "req");
      await payments.saveShopCommission(admin, 0, "req");
    }
  });

  it("supports pickup orders without creating a rider delivery", async () => {
    const shop = (await catalog.getShop(slug))!;
    const branchId = shop.branches[0]!.id;
    const input = checkout(1, {
      branchId,
      fulfillmentMethod: "pickup",
      line1: "3 Dugbe Road",
      area: "Dugbe",
      landmark: "Collect at the shop",
      latitude: shop.pickup.latitude,
      longitude: shop.pickup.longitude,
      accuracyM: null,
      isGift: true,
    });
    const quote = await orders.quoteOrder(customer, input, "req");
    expect(quote.delivery.amount_minor).toBe("0");
    expect(quote.serviceFee.amount_minor).toBe("0");
    expect(quote.total.amount_minor).toBe(quote.subtotal.amount_minor);
    const { reference } = await orders.placeOrder(customer, quote.quoteId, input, "req");
    await pay(reference);
    await orders.acceptOrder(branchOperator, orgId, reference, 10, "req");
    const ready = await orders.markOrderReady(branchOperator, orgId, reference, "req");
    expect(ready.deliveryReference).toBeNull();
    const [stored] = await sql<{ method: string; gift: boolean; address: string | null; deliveries: number }[]>`
      select o.fulfillment_method as method, o.is_gift as gift, o.delivery_address_id as address,
             (select count(*)::int from logistics.deliveries d join commerce.fulfillments f on f.id = d.fulfillment_id where f.order_id = o.id) as deliveries
      from commerce.orders o where o.reference = ${reference}`;
    expect(stored).toMatchObject({ method: "pickup", gift: true, address: null, deliveries: 0 });
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("ready_for_pickup");
    const otherCustomer: Actor = { ...customer, userId: crypto.randomUUID(), customerId: crypto.randomUUID() };
    await expect(orders.markMyPickupCollected(otherCustomer, reference, "req")).rejects.toThrow();
    await orders.markMyPickupCollected(customer, reference, "req");
    await orders.markMyPickupCollected(customer, reference, "req"); // retry is safe and does not fulfil twice
    const collected = await orders.getMyOrder(customer, reference);
    expect(collected.stage).toBe("delivered");
    expect(collected.fulfillmentMethod).toBe("pickup");
    expect(collected.isGift).toBe(true);
  });

  it("shows the business home live figures, per branch, only to the people allowed to see them", async () => {
    const shop = (await catalog.getShop(slug))!;
    const dugbe = shop.branches.find((b) => b.name === "Dugbe")!.id;
    const dugbeManager: Actor = { ...owner, userId: crypto.randomUUID(), memberships: [{ organizationId: orgId, role: "branch_manager", branchIds: [dugbe] }] };
    const dugbeStaff: Actor = { ...dugbeManager, memberships: [{ organizationId: orgId, role: "staff", branchIds: [dugbe] }] };
    const stranger: Actor = { ...owner, userId: crypto.randomUUID(), memberships: [] };

    const before = await orders.getBusinessDashboard(owner, orgId);
    const bodijaBefore = await orders.getBusinessDashboard(branchOperator, orgId);
    const dugbeBefore = await orders.getBusinessDashboard(dugbeManager, orgId);
    // Matches what the Orders tab counts, for the whole business and for one branch.
    expect(before.waiting).toBe((await orders.newShopOrders(owner, orgId)).count);
    expect(dugbeBefore.waiting).toBe((await orders.newShopOrders(dugbeManager, orgId)).count);
    expect(before.branches.map((b) => b.branchName)).toEqual(["Bodija", "Dugbe"]);
    expect(dugbeBefore.branchScoped).toBe(true);
    expect(dugbeBefore.branches).toEqual([]);

    // A pickup order at Dugbe: paid, accepted, collected.
    const input = checkout(1, { branchId: dugbe, fulfillmentMethod: "pickup", line1: "1 Dugbe Road", area: "Dugbe", landmark: "Collect at the shop", latitude: 7.389, longitude: 3.8915, accuracyM: null });
    const quote = await orders.quoteOrder(customer, input, "req");
    const { reference } = await orders.placeOrder(customer, quote.quoteId, input, "req");
    await pay(reference);
    const paid = await orders.getBusinessDashboard(owner, orgId);
    expect(paid.ordersPlacedToday).toBe(before.ordersPlacedToday + 1);
    expect(paid.waiting).toBe(before.waiting + 1);
    await orders.acceptOrder(dugbeManager, orgId, reference, 10, "req");
    expect((await orders.getBusinessDashboard(dugbeManager, orgId)).preparing).toBe(dugbeBefore.preparing + 1);
    await orders.markOrderReady(dugbeManager, orgId, reference, "req");
    await orders.markPickupCollected(dugbeManager, orgId, reference, "req");

    // Today's sales grew by exactly what the ledger credited Dugbe for this order.
    const [credit] = await sql<{ amount: bigint }[]>`
      select -e.amount_minor as amount from finance.ledger_journals j
      join finance.ledger_entries e on e.journal_id = j.id join finance.ledger_accounts a on a.id = e.account_id
      join commerce.orders o on o.id = j.reference_id
      where j.kind = 'order_fulfilled' and o.reference = ${reference} and a.owner_type = 'branch' and a.owner_id = ${dugbe}`;
    expect(credit!.amount).toBeGreaterThan(0n);
    const after = await orders.getBusinessDashboard(owner, orgId);
    expect(BigInt(after.sales!.today.sales.amount_minor) - BigInt(before.sales!.today.sales.amount_minor)).toBe(BigInt(credit!.amount));
    expect(after.sales!.today.orders).toBe(before.sales!.today.orders + 1);
    expect(after.sales!.month.orders).toBe(before.sales!.month.orders + 1);
    const dugbeLine = after.branches.find((b) => b.branchId === dugbe)!;
    expect(dugbeLine.today.orders).toBe(before.branches.find((b) => b.branchId === dugbe)!.today.orders + 1);
    // Bodija's manager sees no change: Dugbe's sale isn't theirs.
    expect((await orders.getBusinessDashboard(branchOperator, orgId)).sales).toEqual(bodijaBefore.sales);
    expect((await orders.getBusinessDashboard(dugbeManager, orgId)).sales!.today.orders).toBe(dugbeBefore.sales!.today.orders + 1);

    // Staff see orders and deliveries but no money; strangers see nothing.
    const staffView = await orders.getBusinessDashboard(dugbeStaff, orgId);
    expect(staffView.sales).toBeNull();
    expect(staffView.branches).toEqual([]);
    expect(staffView.deliveries).not.toBeNull();
    await expect(orders.getBusinessDashboard(stranger, orgId)).rejects.toThrow();
  });

});
