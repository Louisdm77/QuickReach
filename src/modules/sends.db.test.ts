import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * People sending a package to someone else, against a real database, with a
 * stand-in Paystack. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;
const SECRET = "sk_test_quickreach_sends_test";
const paystack = { refunds: 0, verify: {} as Record<string, unknown>, down: false };
const txId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const u = String(input);
  const json = (data: unknown) => new Response(JSON.stringify({ status: true, message: "ok", data }), { status: 200 });
  if (u.endsWith("/transaction/initialize")) {
    const body = JSON.parse(String(init?.body)) as { reference: string };
    return json({ authorization_url: `https://checkout.paystack.com/${body.reference}` });
  }
  const verified = u.match(/\/transaction\/verify\/(.+)$/);
  if (verified && paystack.down) throw new TypeError("fetch failed");
  if (verified && paystack.verify[decodeURIComponent(verified[1]!)]) return json(paystack.verify[decodeURIComponent(verified[1]!)]);
  if (u.endsWith("/refund")) {
    paystack.refunds++;
    return json({ id: txId(), status: "pending" });
  }
  return new Response("not found", { status: 404 });
});
const sign = (body: string) => createHmac("sha512", SECRET).update(body).digest("hex");

describe.skipIf(!url)("sending a package (database)", () => {
  let logistics: typeof import("@/modules/logistics/server");
  let sql: import("@/platform/db").Sql;
  const dropoffCodeOf = async (ref: string) =>
    (await sql<{ c: string }[]>`select k.dropoff_code as c from logistics.delivery_codes k join logistics.deliveries d on d.id = k.delivery_id where d.reference = ${ref}`)[0]!.c;

  let sender: Actor;
  let ibadanId = "";
  const admin: Actor = { userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };

  const send = (overrides: Record<string, unknown> = {}) => ({
    senderName: "Ade Sender",
    senderPhone: "+2348031112222",
    pickupLine1: "4 Bodija Road",
    pickupArea: "Bodija",
    pickupLandmark: "Beside the market gate",
    pickupLatitude: 7.4352,
    pickupLongitude: 3.9133,
    pickupAccuracyM: null,
    recipientName: "Bola Receiver",
    recipientPhone: "+2348059993333",
    line1: "5 Dugbe Market Road",
    area: "Dugbe",
    landmark: "Beside the filling station",
    instructions: null,
    latitude: 7.3886,
    longitude: 3.8912,
    accuracyM: 20,
    sizeClass: "small" as const,
    packageDescription: "A phone charger",
    ...overrides,
  });
  const makeCustomer = async (): Promise<Actor> => {
    const userId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${userId}, ${`sender-${userId.slice(0, 8)}@example.com`}, now())`;
    const orders = await import("@/modules/orders/server");
    await orders.becomeCustomer(userId, "req");
    const [c] = await sql<{ id: string }[]>`select id from identity.customers where user_id = ${userId}`;
    return { userId, platformRoles: [], memberships: [], driverId: null, customerId: c!.id, mfaVerifiedAt: null };
  };
  const pay = async (reference: string) => {
    const [intent] = await sql<{ ref: string; amount: bigint }[]>`
      select i.provider_reference as ref, i.amount_minor as amount from finance.payment_intents i
      join logistics.deliveries d on d.id = i.delivery_id where d.reference = ${reference} order by i.created_at desc limit 1`;
    const body = JSON.stringify({ event: "charge.success", data: { id: txId(), reference: intent!.ref, amount: Number(intent!.amount), currency: "NGN", fees: 1500, paid_at: new Date().toISOString() } });
    expect((await logistics.handlePaystackWebhook(body, sign(body), "req")).status).toBe(200);
    return intent!;
  };

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    vi.stubEnv("PAYSTACK_SECRET_KEY", SECRET);
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "pk_test_quickreach_sends_test");
    vi.stubGlobal("fetch", fakeFetch);
    logistics = await import("@/modules/logistics/server");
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
    await sql`update logistics.deliveries set status = 'cancelled' where status = 'searching_for_driver'`;
    sender = await makeCustomer();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("prices from pin to pin and refuses pins outside the area", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    expect(BigInt(quote.total.amount_minor)).toBeGreaterThanOrEqual(100_000n);
    await expect(logistics.quotePersonalDelivery(sender, send({ pickupLatitude: 6.5244, pickupLongitude: 3.3792 }), "req")).rejects.toThrow(/doesn't collect from there/);
    await expect(logistics.quotePersonalDelivery(sender, send({ latitude: 6.5244, longitude: 3.3792 }), "req")).rejects.toThrow(/outside the area/);
    await expect(logistics.quotePersonalDelivery(sender, send({ latitude: 7.4352, longitude: 3.9133 }), "req")).rejects.toThrow(/same place/);
    const business: Actor = { ...sender, customerId: null };
    await expect(logistics.quotePersonalDelivery(business, send(), "req")).rejects.toThrow();
  });

  it("waits for payment, then goes to riders; the receiver gets a text naming the sender", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    await expect(logistics.createPersonalDelivery(sender, quote.quoteId, send({ latitude: 7.39 }), "req")).rejects.toThrow(/addresses changed/);
    const { reference, checkoutUrl } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    expect(checkoutUrl).toContain("checkout.paystack.com/QRP-");
    expect((await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req")).reference).toBe(reference); // pressing twice
    expect((await logistics.getMySend(sender, reference)).status).toBe("pending");

    await pay(reference);
    const detail = await logistics.getMySend(sender, reference);
    expect(detail.status).toBe("searching_for_driver");
    expect(detail.payment.status).toBe("paid");
    expect(detail.pickupCode).toMatch(/^\d{4}$/);
    // The sender gets both codes (the receiver may not use QuickReach).
    expect(detail.receiverCode).toBe(await dropoffCodeOf(reference));
    const [text] = await sql<{ n: number }[]>`
      select count(*)::int as n from engagement.notifications
      where template_code = 'delivery.customer_on_the_way' and recipient_phone_e164 = '+2348059993333'
        and variables ->> 'deliveryId' = ${detail.id}`;
    expect(text?.n).toBe(1);

    // Riders see the sender's name, not a business.
    const fleet = await import("@/modules/fleet/server");
    const riderUser = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${riderUser}, ${`srider-${riderUser.slice(0, 8)}@example.com`}, now())`;
    await fleet.applyAsRider(riderUser, { phone: `+23482${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: ibadanId, vehicleType: "motorcycle", plateNumber: `SP${riderUser.slice(0, 6).toUpperCase()}`, make: null, model: null, color: "Green" }, "req");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${riderUser}`;
    await fleet.reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    const rider: Actor = { userId: riderUser, platformRoles: [], memberships: [], driverId: driver!.id, customerId: null, mfaVerifiedAt: null };
    await logistics.setRiderOnline(rider, true, "req");
    const job = (await logistics.getRiderDashboard(rider)).openJobs.find((j) => j.reference === reference);
    expect(job?.businessName).toBe("Ade Sender (personal send)");
    await logistics.acceptJob(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    await logistics.confirmDropoff(rider, reference, await dropoffCodeOf(reference), "req");
    await logistics.setRiderOnline(rider, false, "req");
    const finished = await logistics.getMySend(sender, reference);
    expect(finished.status).toBe("delivered");
    expect(finished.receiverCode).toBeNull();
    const tracking = await logistics.getTrackingView(detail.trackingToken);
    expect(tracking?.businessName).toBe("Ade Sender");
  });

  it("refunds in full when the sender cancels before pickup, and keeps sends private", async () => {
    const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
    const { reference } = await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req");
    const intent = await pay(reference);
    const stranger = await makeCustomer();
    await expect(logistics.getMySend(stranger, reference)).rejects.toThrow();
    await expect(logistics.cancelMySend(stranger, reference, "req")).rejects.toThrow();
    expect(await logistics.listMySends(stranger)).toHaveLength(0);

    const before = paystack.refunds;
    await logistics.cancelMySend(sender, reference, "req");
    expect(paystack.refunds).toBe(before + 1);
    expect((await logistics.getMySend(sender, reference)).payment.status).toBe("refund_pending");
    const done = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
    expect((await logistics.handlePaystackWebhook(done, sign(done), "req")).status).toBe(200);
    expect((await logistics.getMySend(sender, reference)).payment.status).toBe("refunded");
    expect((await logistics.listMySends(sender)).map((s) => s.reference)).toContain(reference);
  });

  it("can't be sent without online payment", async () => {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "");
    try {
      const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
      expect(quote.canPay).toBe(false);
      await expect(logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req")).rejects.toThrow(/payment isn't set up/);
    } finally {
      vi.stubEnv("PAYSTACK_SECRET_KEY", SECRET);
    }
  });

  it("cancels sends never paid for after an hour, unless Paystack says they were paid", async () => {
    const create = async () => {
      const quote = await logistics.quotePersonalDelivery(sender, send(), "req");
      return (await logistics.createPersonalDelivery(sender, quote.quoteId, send(), "req")).reference;
    };
    const abandoned = await create();
    const paidLate = await create();
    const fresh = await create();
    await sql`update logistics.deliveries set created_at = now() - interval '2 hours' where reference in ${sql([abandoned, paidLate])}`;
    const [late] = await sql<{ ref: string; amount: bigint }[]>`
      select i.provider_reference as ref, i.amount_minor as amount from finance.payment_intents i join logistics.deliveries d on d.id = i.delivery_id where d.reference = ${paidLate}`;

    // Paystack can't be reached: nothing is cancelled, it tries again later.
    paystack.down = true;
    await logistics.expireUnpaidDeliveries("req");
    paystack.down = false;
    const statusNow = async (ref: string) => (await sql<{ status: string }[]>`select status from logistics.deliveries where reference = ${ref}`)[0]?.status;
    expect(await statusNow(abandoned)).toBe("pending");
    expect(await statusNow(paidLate)).toBe("pending");

    paystack.verify[late!.ref] = { id: txId(), status: "success", reference: late!.ref, amount: Number(late!.amount), currency: "NGN", fees: 1500, paid_at: new Date().toISOString() };
    expect(await logistics.expireUnpaidDeliveries("req")).toBeGreaterThanOrEqual(1);
    const statusOf = async (ref: string) => (await sql<{ status: string }[]>`select status from logistics.deliveries where reference = ${ref}`)[0]?.status;
    expect(await statusOf(abandoned)).toBe("cancelled");
    expect(await statusOf(paidLate)).toBe("searching_for_driver"); // paid at the last moment: sent to riders
    expect(await statusOf(fresh)).toBe("pending");
    const [intent] = await sql<{ status: string }[]>`
      select i.status from finance.payment_intents i join logistics.deliveries d on d.id = i.delivery_id where d.reference = ${abandoned}`;
    expect(intent?.status).toBe("cancelled");
    const [audit] = await sql<{ n: number }[]>`
      select count(*)::int as n from platform.audit_log a join logistics.deliveries d on d.id = a.resource_id
      where d.reference = ${abandoned} and a.action = 'delivery.expired_unpaid'`;
    expect(audit?.n).toBe(1);
  });
});
