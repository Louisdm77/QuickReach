import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Paying for deliveries with Paystack, against a real database. Paystack's
 * API is replaced by a stand-in; webhooks are signed exactly as Paystack signs
 * them. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;
const SECRET = "sk_test_quickreach_payments_test";

const paystack = { verifyStatus: "success", verifyAmount: 0, refunds: 0, initialized: 0 };
/** Paystack transaction ids are unique; so are ours, even across test runs. */
const txId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const u = String(input);
  const json = (data: unknown) => new Response(JSON.stringify({ status: true, message: "ok", data }), { status: 200 });
  if (u.endsWith("/transaction/initialize")) {
    paystack.initialized++;
    const body = JSON.parse(String(init?.body)) as { reference: string };
    return json({ authorization_url: `https://checkout.paystack.com/${body.reference}` });
  }
  const verify = /\/transaction\/verify\/(.+)$/.exec(u);
  if (verify) return json({ id: txId(), status: paystack.verifyStatus, reference: decodeURIComponent(verify[1]!), amount: paystack.verifyAmount, currency: "NGN", fees: 2500, paid_at: new Date().toISOString(), channel: "card" });
  if (u.endsWith("/refund")) {
    paystack.refunds++;
    return json({ id: Date.now() * 1000 + paystack.refunds, status: "pending" });
  }
  return new Response("not found", { status: 404 });
});

const sign = (body: string) => createHmac("sha512", SECRET).update(body).digest("hex");

describe.skipIf(!url)("delivery payments (database)", () => {
  let logistics: typeof import("@/modules/logistics/server");
  let sql: import("@/platform/db").Sql;
  let owner: Actor;
  let orgId = "";
  let branchId = "";
  const admin: Actor = { userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };
  const request = () => ({
    branchId, recipientName: "Pay Customer", recipientPhone: "+2348059997777", line1: "5 Dugbe Market Road", area: "Dugbe", landmark: "Beside the filling station",
    instructions: null, latitude: 7.3886, longitude: 3.8912, accuracyM: 20, sizeClass: "small" as const, priority: "standard" as const, packageDescription: null, externalReference: null,
  });
  const book = async () => {
    const q = await logistics.quoteDelivery(owner, orgId, request(), "req");
    return logistics.createDeliveryRequest(owner, orgId, q.quoteId, request(), "req");
  };
  const intentFor = async (reference: string) => {
    const [row] = await sql<{ ref: string; amount: bigint; status: string }[]>`
      select i.provider_reference as ref, i.amount_minor as amount, i.status from finance.payment_intents i
      join logistics.deliveries d on d.id = i.delivery_id where d.reference = ${reference} order by i.created_at desc limit 1`;
    return row!;
  };
  const statusOf = async (reference: string) => (await sql<{ status: string }[]>`select status from logistics.deliveries where reference = ${reference}`)[0]!.status;

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    vi.stubEnv("PAYSTACK_SECRET_KEY", SECRET);
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "pk_test_quickreach_payments_test");
    vi.stubGlobal("fetch", fakeFetch);
    logistics = await import("@/modules/logistics/server");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    const geo = await import("@/modules/geo/server");
    const pricing = await import("@/modules/pricing/server");
    await geo.setDeliveryArea(admin, city!.id, { latitude: 7.3775, longitude: 3.947, radiusKm: 25 }, "req");
    await pricing.savePriceSettings(admin, city!.id, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: null, expressSurchargeMinor: null, largeSurchargeMinor: null, bulkySurchargeMinor: null }, "req");
    await geo.setCityStatus(admin, city!.id, "pilot", "req").catch(() => undefined);

    const ownerId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${ownerId}, ${`pay-${ownerId.slice(0, 8)}@example.com`}, now())`;
    const orgs = await import("@/modules/organizations/server");
    const { slug } = await orgs.registerBusiness(ownerId, { businessName: "Pay Test Shop", vendorType: "social_seller", sellsOnMarketplace: false, usesLogistics: true, branchName: "Dugbe", cityId: city!.id, line1: "3 Dugbe Road", area: "Dugbe", landmark: "Beside the bank", phone: "+2348031237777", latitude: 7.3886, longitude: 3.8912, accuracyM: 15 }, "req");
    const [org] = await sql<{ id: string; branch: string }[]>`select o.id, (select id from org.vendor_branches b where b.organization_id = o.id limit 1) as branch from org.organizations o where o.slug = ${slug}`;
    orgId = org!.id;
    branchId = org!.branch;
    owner = { userId: ownerId, platformRoles: [], memberships: [{ organizationId: orgId, role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("holds a new delivery until it is paid, and reuses the payment page", async () => {
    const { reference, needsPayment } = await book();
    expect(needsPayment).toBe(true);
    expect(await statusOf(reference)).toBe("pending");
    const first = await logistics.startDeliveryCheckout(owner, orgId, reference, "req");
    expect(first.checkoutUrl).toContain("checkout.paystack.com/QRP-");
    const again = await logistics.startDeliveryCheckout(owner, orgId, reference, "req");
    expect(again.checkoutUrl).toBe(first.checkoutUrl);
    const detail = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(detail.payment.status).toBe("unpaid");
    expect(detail.pickupCode).toBeNull(); // codes only once it's paid
  });

  it("accepts only correctly signed webhooks for the exact amount, once", async () => {
    const { reference } = await book();
    await logistics.startDeliveryCheckout(owner, orgId, reference, "req");
    const intent = await intentFor(reference);
    const chargeId = txId();
    const event = (amount: bigint) => JSON.stringify({ event: "charge.success", data: { id: amount === intent.amount ? chargeId : chargeId + 1, reference: intent.ref, amount: Number(amount), currency: "NGN", fees: 2500, paid_at: new Date().toISOString() } });

    const good = event(intent.amount);
    expect((await logistics.handlePaystackWebhook(good, "0".repeat(128), "req")).status).toBe(401);
    expect((await logistics.handlePaystackWebhook(good, null, "req")).status).toBe(401);

    const wrong = event(intent.amount - 100n);
    await expect(logistics.handlePaystackWebhook(wrong, sign(wrong), "req")).rejects.toThrow(/does not match/);
    expect(await statusOf(reference)).toBe("pending");

    expect((await logistics.handlePaystackWebhook(good, sign(good), "req")).status).toBe(200);
    expect((await logistics.handlePaystackWebhook(good, sign(good), "req")).status).toBe(200); // replay
    expect(await statusOf(reference)).toBe("searching_for_driver");
    expect((await intentFor(reference)).status).toBe("successful");
    const [journals] = await sql<{ n: number }[]>`
      select count(*)::int as n from finance.ledger_journals j join finance.payment_intents i on i.id = j.reference_id
      where i.provider_reference = ${intent.ref} and j.kind = 'delivery_payment'`;
    expect(journals?.n).toBe(1);
    const detail = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(detail.payment.status).toBe("paid");
    expect(detail.pickupCode).toMatch(/^\d{4}$/);
  });

  it("confirms with Paystack directly when the business comes back, and refunds on cancel", async () => {
    const { reference } = await book();
    await logistics.startDeliveryCheckout(owner, orgId, reference, "req");
    const intent = await intentFor(reference);
    paystack.verifyStatus = "abandoned";
    paystack.verifyAmount = Number(intent.amount);
    expect(await logistics.confirmDeliveryPayment(owner, orgId, reference, "req")).toBe("failed");
    expect(await statusOf(reference)).toBe("pending");
    paystack.verifyStatus = "success";
    expect(await logistics.confirmDeliveryPayment(owner, orgId, reference, "req")).toBe("paid");
    expect(await statusOf(reference)).toBe("searching_for_driver");

    const before = paystack.refunds;
    await logistics.cancelDelivery(owner, orgId, reference, "req");
    expect(paystack.refunds).toBe(before + 1);
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).payment.status).toBe("refund_pending");

    const done = JSON.stringify({ event: "refund.processed", data: { id: txId(), transaction_reference: intent.ref, amount: Number(intent.amount) } });
    expect((await logistics.handlePaystackWebhook(done, sign(done), "req")).status).toBe(200);
    expect((await intentFor(reference)).status).toBe("refunded");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).payment.status).toBe("refunded");
  });

  it("cancelling an unpaid delivery just closes the payment page", async () => {
    const { reference } = await book();
    await logistics.startDeliveryCheckout(owner, orgId, reference, "req");
    const before = paystack.refunds;
    await logistics.cancelDelivery(owner, orgId, reference, "req");
    expect(paystack.refunds).toBe(before);
    expect((await intentFor(reference)).status).toBe("cancelled");
    await expect(logistics.startDeliveryCheckout(owner, orgId, reference, "req")).rejects.toThrow(/doesn't need paying/);
  });
});
