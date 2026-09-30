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

const paystack = { refunds: 0, verify: {} as Record<string, unknown> };
const txId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const u = String(input);
  const json = (data: unknown) => new Response(JSON.stringify({ status: true, message: "ok", data }), { status: 200 });
  if (u.endsWith("/transaction/initialize")) {
    const body = JSON.parse(String(init?.body)) as { reference: string };
    return json({ authorization_url: `https://checkout.paystack.com/${body.reference}` });
  }
  const verified = u.match(/\/transaction\/verify\/(.+)$/);
  if (verified && paystack.verify[decodeURIComponent(verified[1]!)]) return json(paystack.verify[decodeURIComponent(verified[1]!)]);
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
  const dropoffCodeOf = async (ref: string) =>
    (await sql<{ c: string }[]>`select k.dropoff_code as c from logistics.delivery_codes k join logistics.deliveries d on d.id = k.delivery_id where d.reference = ${ref}`)[0]!.c;

  let owner: Actor;
  let customer: Actor;
  let orgId = "";
  let slug = "";
  let variantId = "";
  let ibadanId = "";
  const admin: Actor = { userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };

  const checkout = (quantity = 2, overrides: Record<string, unknown> = {}) => ({
    shopSlug: slug,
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
    await orgs.reviewBusiness(admin, orgId, { decision: "approve", note: null }, "req");
    await catalog.saveProduct(owner, orgId, null, { name: "Jollof rice and chicken", description: "With plantain", price: "2500", sizeClass: "small", active: true }, "req");
    await catalog.saveShopHours(owner, orgId, [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, opens: "00:00", closes: "24:00" })), "req");
    variantId = (await catalog.getShop(slug))!.products[0]!.variantId;
    customer = await makeCustomer();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("lists verified, open shops with their products", async () => {
    const shops = await catalog.listShops(ibadanId, "jollof");
    expect(shops.map((s) => s.slug)).toContain(slug);
    const shop = await catalog.getShop(slug);
    expect(shop?.open).toBe(true);
    expect(shop?.products[0]?.price.amount_minor).toBe("250000");
  });

  it("keeps one role per account", async () => {
    await expect(orders.becomeCustomer(owner.userId, "req")).rejects.toThrow(/business account/);
    await expect(orders.quoteOrder(owner, checkout(), "req")).rejects.toThrow();
  });

  it("prices on the server and refuses a changed cart", async () => {
    const quote = await orders.quoteOrder(customer, checkout(2), "req");
    expect(quote.subtotal.amount_minor).toBe("500000");
    expect(BigInt(quote.total.amount_minor)).toBe(500_000n + BigInt(quote.delivery.amount_minor));
    await expect(orders.placeOrder(customer, quote.quoteId, checkout(3), "req")).rejects.toThrow(/cart or address changed/);
    const other = await makeCustomer();
    await expect(orders.placeOrder(other, quote.quoteId, checkout(2), "req")).rejects.toThrow();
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

    await expect(orders.markOrderReady(owner, orgId, reference, "req")).rejects.toThrow(/Accept the order first/);
    await orders.acceptOrder(owner, orgId, reference, 20, "req");
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("preparing");
    const { deliveryReference } = await orders.markOrderReady(owner, orgId, reference, "req");
    expect((await orders.markOrderReady(owner, orgId, reference, "req")).deliveryReference).toBe(deliveryReference); // only one rider
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("finding_rider");
    await expect(orders.rejectOrder(owner, orgId, reference, "Changed my mind", "req")).rejects.toThrow(/rider/);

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
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("rider_to_shop");
    const detail = await logistics.getOrganizationDelivery(owner, orgId, deliveryReference);
    await logistics.arriveAtPickup(rider, deliveryReference, "req");
    await logistics.confirmPickup(rider, deliveryReference, detail.pickupCode!, "req");
    const moving = await orders.getMyOrder(customer, reference);
    expect(moving.stage).toBe("on_the_way");
    expect(moving.trackingToken).toBeTruthy();
    expect(moving.deliveryCode).toMatch(/^\d{4}$/); // the customer sees their code
    expect((await orders.listShopOrders(owner, orgId)).find((o) => o.reference === reference)?.deliveryCode).toBeNull(); // the shop doesn't
    const paid = await logistics.confirmDropoff(rider, deliveryReference, await dropoffCodeOf(deliveryReference), "req");
    expect(paid).toBeTruthy();
    await logistics.setRiderOnline(rider, false, "req");

    const done = await orders.getMyOrder(customer, reference);
    expect(done.stage).toBe("delivered");
    const money = await payments.getBusinessEarnings(owner, orgId);
    expect(money.owed.amount_minor).toBe("500000");
    expect(money.sales.find((s) => s.reference === reference)?.status).toBe("fulfilled");
    const report = await payments.getMoneyReport(admin);
    expect(BigInt(report.owedToBusinesses.amount_minor)).toBeGreaterThanOrEqual(500_000n);
    expect(report.totals.today.itemSales).toBeGreaterThanOrEqual(500_000n);

    // Ledger: the item money moved from "held" to the business, and every journal balances.
    const [unbalanced] = await sql<{ n: number }[]>`
      select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(unbalanced?.n).toBe(0);

    // Paying the business by bank transfer.
    await expect(payments.recordManualBusinessPayout(admin, orgId, 600_000n, "Too much", "req")).rejects.toThrow(/more than/);
    await payments.recordManualBusinessPayout(admin, orgId, 300_000n, "GTB transfer 28 Sept", "req");
    const after = await payments.getBusinessEarnings(owner, orgId);
    expect(after.owed.amount_minor).toBe("200000");
    expect(after.payouts[0]?.note).toBe("GTB transfer 28 Sept");
    const balances = await payments.listBusinessBalances(admin);
    expect(balances.find((b) => b.organizationId === orgId)?.owed.amount_minor).toBe("200000");
  });

  it("refunds the customer in full when the business can't do the order", async () => {
    const { reference } = await placePaid(customer, 1);
    const before = paystack.refunds;
    await expect(orders.rejectOrder(owner, orgId, reference, "x", "req")).rejects.toThrow(/why/);
    await orders.rejectOrder(owner, orgId, reference, "Out of stock", "req");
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

  it("refunds when the order's delivery is cancelled before pickup", async () => {
    const { reference } = await placePaid(customer, 1);
    await orders.acceptOrder(owner, orgId, reference, 10, "req");
    const { deliveryReference } = await orders.markOrderReady(owner, orgId, reference, "req");
    const before = paystack.refunds;
    await logistics.opsCancelDelivery(admin, deliveryReference, "Shop closed early", "req");
    expect(paystack.refunds).toBe(before + 1);
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("cancelled");
  });

  it("keeps each customer's orders private", async () => {
    const { reference } = await placePaid(customer, 1);
    const stranger = await makeCustomer();
    await expect(orders.getMyOrder(stranger, reference)).rejects.toThrow();
    expect(await orders.listMyOrders(stranger)).toHaveLength(0);
    expect((await orders.listMyOrders(customer)).map((o) => o.reference)).toContain(reference);
  });

  it("cancels orders never paid for after an hour, unless Paystack says they were paid", async () => {
    const place = async () => {
      const quote = await orders.quoteOrder(customer, checkout(1), "req");
      return (await orders.placeOrder(customer, quote.quoteId, checkout(1), "req")).reference;
    };
    const abandoned = await place();
    const paidLate = await place();
    const fresh = await place();
    await sql`update commerce.orders set created_at = now() - interval '2 hours' where reference in ${sql([abandoned, paidLate])}`;
    const late = await intentOf(paidLate);
    paystack.verify[late.ref] = { id: txId(), status: "success", reference: late.ref, amount: Number(late.amount), currency: "NGN", fees: 3000, paid_at: new Date().toISOString() };

    expect(await orders.expireUnpaidOrders("req")).toBeGreaterThanOrEqual(1);
    const statusOf = async (ref: string) => (await sql<{ status: string; cancel_reason: string | null }[]>`select status, cancel_reason from commerce.orders where reference = ${ref}`)[0];
    expect(await statusOf(abandoned)).toEqual({ status: "cancelled", cancel_reason: "Payment not completed in time" });
    expect((await intentOf(abandoned)).status).toBe("cancelled");
    expect((await statusOf(paidLate))?.status).toBe("pending"); // paid at the last moment: now waiting for the shop
    expect((await intentOf(paidLate)).status).toBe("successful");
    expect((await statusOf(fresh))?.status).toBe("pending");
    expect((await orders.getMyOrder(customer, abandoned)).stage).toBe("cancelled");
    expect(await orders.expireUnpaidOrders("req")).toBe(0); // nothing left to do
  });

  it("refunds the items (not the delivery) when an order comes back undelivered", async () => {
    const { reference, quote } = await placePaid(customer, 1);
    await orders.acceptOrder(owner, orgId, reference, 10, "req");
    const { deliveryReference } = await orders.markOrderReady(owner, orgId, reference, "req");
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    await logistics.acceptJob(rider, deliveryReference, "req");
    const detail = await logistics.getOrganizationDelivery(owner, orgId, deliveryReference);
    await logistics.confirmPickup(rider, deliveryReference, detail.pickupCode!, "req");
    const owedBefore = BigInt((await payments.getBusinessEarnings(owner, orgId)).owed.amount_minor);

    await logistics.reportMissedDropoff(rider, deliveryReference, { reason: "refused", calls: 1, note: null }, "req");
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("rider_waiting");
    await logistics.startReturn(rider, deliveryReference, "req"); // refused: no need to wait
    expect((await orders.getMyOrder(customer, reference)).stage).toBe("returning");
    const refundsBefore = paystack.refunds;
    await logistics.confirmReturn(rider, deliveryReference, detail.pickupCode!, "req");
    expect(paystack.refunds).toBe(refundsBefore + 1);

    const view = await orders.getMyOrder(customer, reference);
    expect(view.stage).toBe("cancelled");
    expect(view.cancelReason).toBe("The receiver refused the package");
    const [refund] = await sql<{ amount: bigint }[]>`
      select r.amount_minor as amount from finance.refunds r join finance.payment_intents i on i.id = r.payment_intent_id
      join commerce.orders o on o.id = i.order_id where o.reference = ${reference}`;
    expect(refund?.amount).toBe(BigInt(quote.subtotal.amount_minor));
    // The shop has its goods back, so it isn't owed the item money.
    expect(BigInt((await payments.getBusinessEarnings(owner, orgId)).owed.amount_minor)).toBe(owedBefore);

    const intent = await intentOf(reference);
    const processed = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(refund!.amount) } });
    expect((await logistics.handlePaystackWebhook(processed, sign(processed), "req")).status).toBe(200);
    expect((await intentOf(reference)).status).toBe("partially_refunded");
    const [unbalanced] = await sql<{ n: number }[]>`
      select count(*)::int as n from (select journal_id from finance.ledger_entries group by journal_id having sum(amount_minor) <> 0) x`;
    expect(unbalanced?.n).toBe(0);
    await logistics.setRiderOnline(rider, false, "req");
  });

  const deliverOrder = async (reference: string) => {
    await orders.acceptOrder(owner, orgId, reference, 10, "req");
    const { deliveryReference } = await orders.markOrderReady(owner, orgId, reference, "req");
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    await logistics.acceptJob(rider, deliveryReference, "req");
    const detail = await logistics.getOrganizationDelivery(owner, orgId, deliveryReference);
    await logistics.confirmPickup(rider, deliveryReference, detail.pickupCode!, "req");
    await logistics.confirmDropoff(rider, deliveryReference, await dropoffCodeOf(deliveryReference), "req");
    await logistics.setRiderOnline(rider, false, "req");
    return { deliveryReference, rider };
  };

  it("lets the customer rate the shop and rider after delivery, and the business rate the rider", async () => {
    const reviews = await import("@/modules/reviews/server");
    const { reference } = await placePaid(customer, 1);
    expect((await reviews.myOrderRatings(customer, reference)).canRate).toBe(false);
    await expect(reviews.rateOrder(customer, reference, { shopRating: 5, riderRating: 5, comment: null }, "req")).rejects.toThrow(/once it's delivered/);
    const { deliveryReference, rider } = await deliverOrder(reference);

    const before = await reviews.myOrderRatings(customer, reference);
    expect(before).toMatchObject({ shop: null, rider: null, canRate: true });
    await expect(reviews.rateOrder(customer, reference, { shopRating: 6, riderRating: null, comment: null }, "req")).rejects.toThrow(/1 to 5/);
    await expect(reviews.rateOrder(customer, reference, { shopRating: null, riderRating: null, comment: null }, "req")).rejects.toThrow(/Tap the stars/);
    await reviews.rateOrder(customer, reference, { shopRating: 4, riderRating: 5, comment: "  Tasty,   hot  " }, "req");
    await reviews.rateOrder(customer, reference, { shopRating: 1, riderRating: 1, comment: null }, "req"); // a second try changes nothing
    expect(await reviews.myOrderRatings(customer, reference)).toMatchObject({ shop: 4, rider: 5 });
    const stranger = await makeCustomer();
    await expect(reviews.rateOrder(stranger, reference, { shopRating: 1, riderRating: null, comment: null }, "req")).rejects.toThrow();

    const shopSummary = (await reviews.shopRatings([orgId])).get(orgId);
    expect(shopSummary?.count).toBeGreaterThanOrEqual(1);
    const latest = (await reviews.listShopReviews(orgId, 1))[0];
    expect(latest).toMatchObject({ rating: 4, comment: "Tasty, hot" });
    expect((await reviews.riderRating(rider.driverId!)).average).toBe(5);

    // The business rates the rider on the same delivery; riders see their average.
    await reviews.rateBusinessRider(owner, orgId, deliveryReference, { rating: 3, comment: "Late" }, "req");
    expect((await reviews.businessRiderRating(owner, orgId, deliveryReference)).rating).toBe(3);
    const mine = await reviews.myRiderRatings(rider);
    expect(mine.count).toBe(2);
    expect(mine.average).toBe(4);

    // Staff hide an unfair one: it no longer counts.
    const [low] = await reviews.listReviewsForStaff(admin, "all");
    await expect(reviews.listReviewsForStaff(owner, "all")).rejects.toThrow();
    const late = (await reviews.listReviewsForStaff(admin, "all")).find((r) => r.comment === "Late")!;
    expect(low).toBeTruthy();
    await reviews.setReviewHidden(admin, late.id, true, "req");
    expect((await reviews.riderRating(rider.driverId!)).average).toBe(5);
    expect((await reviews.listReviewsForStaff(admin, "hidden")).map((r) => r.id)).toContain(late.id);
  });

  it("sells options with their own price, and refuses sold-out items and closed shops", async () => {
    const [p] = await sql<{ id: string }[]>`select product_id as id from catalog.product_variants where id = ${variantId}`;
    const base = { name: "Test Amala", description: null, price: "2500", sizeClass: "small" as const, active: true };
    await expect(catalog.saveProduct(owner, orgId, p!.id, { ...base, options: "Large 3000" }, "req")).rejects.toThrow(/name, price/);
    await expect(catalog.saveProduct(owner, orgId, p!.id, { ...base, options: "Large, 3000\nlarge, 3100" }, "req")).rejects.toThrow(/twice/);
    await catalog.saveProduct(owner, orgId, p!.id, { ...base, options: "Large, 3,000\nWith extra meat: 4000" }, "req");
    const shop = await catalog.getShop(slug);
    const product = shop!.products.find((x) => x.id === p!.id)!;
    expect(product.variantId).toBe(variantId); // the main price keeps its variant
    expect(product.options.map((o) => [o.name, o.price.amount_minor])).toEqual([["Large", "300000"], ["With extra meat", "400000"]]);

    const large = product.options[0]!.variantId;
    const quote = await orders.quoteOrder(customer, checkout(1, { items: [{ variantId: large, quantity: 2 }] }), "req");
    expect(quote.subtotal.amount_minor).toBe("600000");
    expect(quote.lines[0]?.name).toBe("Test Amala (Large)");

    // Dropping an option stops it being sold.
    await catalog.saveProduct(owner, orgId, p!.id, { ...base, options: "With extra meat, 4000" }, "req");
    await expect(orders.quoteOrder(customer, checkout(1, { items: [{ variantId: large, quantity: 1 }] }), "req")).rejects.toThrow(/no longer available/);

    // Sold out: shown, but can't be ordered.
    await catalog.saveProduct(owner, orgId, p!.id, { ...base, options: "", soldOut: true }, "req");
    expect((await catalog.getShop(slug))!.products.find((x) => x.id === p!.id)?.soldOut).toBe(true);
    await expect(orders.quoteOrder(customer, checkout(1), "req")).rejects.toThrow(/sold out/);
    await catalog.saveProduct(owner, orgId, p!.id, { ...base, options: "", soldOut: false }, "req");

    // Opening hours: closed all day today means no orders now.
    const today = new Date().toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", weekday: "short" });
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(today);
    await expect(catalog.saveShopHours(owner, orgId, [{ weekday: 1, opens: "18:00", closes: "08:00" }], "req")).rejects.toThrow(/after opening/);
    await catalog.saveShopHours(owner, orgId, [{ weekday: (weekday + 1) % 7, opens: "08:00", closes: "20:00" }], "req");
    const closed = await catalog.getShop(slug);
    expect(closed?.openNow).toBe(false);
    expect(closed?.opensNext).toBe("tomorrow at 08:00");
    await expect(orders.quoteOrder(customer, checkout(1), "req")).rejects.toThrow(/closed right now/);
    await expect(catalog.saveShopHours(owner, orgId, [], "req")).rejects.toThrow(/at least one day/);
    const all = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, opens: "00:00", closes: "24:00" }));
    await catalog.saveShopHours(owner, orgId, all, "req");
    expect((await catalog.getShop(slug))?.openNow).toBe(true);
    expect(await catalog.getShopHours(orgId)).toHaveLength(7);
  });
});
