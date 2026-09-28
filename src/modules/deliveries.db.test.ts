import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Delivery area, prices, and business delivery requests against a real
 * database. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

const BODIJA = { latitude: 7.4353, longitude: 3.9153 }; // branch
const DUGBE = { latitude: 7.3886, longitude: 3.8912 }; // customer, ~5.9 km away
const OYO_TOWN = { latitude: 7.8526, longitude: 3.9313 }; // ~46 km north, outside a 25 km area

describe.skipIf(!url)("delivery requests (database)", () => {
  let geo: typeof import("@/modules/geo/server");
  let pricing: typeof import("@/modules/pricing/server");
  let logistics: typeof import("@/modules/logistics/server");
  let orgs: typeof import("@/modules/organizations/server");
  let sql: import("@/platform/db").Sql;
  let ibadanId = "";
  let orgId = "";
  let branchId = "";
  let owner: Actor;

  const admin: Actor = {
    userId: "00000000-0000-4000-8000-0000000000e1",
    platformRoles: [{ role: "super_admin", cityIds: null }],
    memberships: [],
    driverId: null,
    customerId: null,
    mfaVerifiedAt: new Date(),
  };

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    geo = await import("@/modules/geo/server");
    pricing = await import("@/modules/pricing/server");
    logistics = await import("@/modules/logistics/server");
    orgs = await import("@/modules/organizations/server");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    ibadanId = city!.id;

    const ownerId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${ownerId}, ${`dr-${ownerId.slice(0, 8)}@example.com`}, now())`;
    const { slug } = await orgs.registerBusiness(
      ownerId,
      { businessName: "Delivery Test Shop", vendorType: "social_seller", sellsOnMarketplace: false, usesLogistics: true, branchName: "Bodija", cityId: ibadanId, line1: "2 Bodija Estate", area: "Bodija", landmark: "Near the gate", phone: "+2348031230000", ...BODIJA, accuracyM: 15 },
      "req",
    );
    const [org] = await sql<{ id: string; branch: string }[]>`
      select o.id, (select id from org.vendor_branches b where b.organization_id = o.id limit 1) as branch from org.organizations o where o.slug = ${slug}`;
    orgId = org!.id;
    branchId = org!.branch;
    owner = { userId: ownerId, platformRoles: [], memberships: [{ organizationId: orgId, role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };
  });

  const request = (overrides: Record<string, unknown> = {}) => ({
    branchId,
    recipientName: "Tola Customer",
    recipientPhone: "+2348059998888",
    line1: "5 Dugbe Market Road",
    area: "Dugbe",
    landmark: "Beside the filling station",
    instructions: "Call on arrival",
    ...DUGBE,
    accuracyM: 20,
    sizeClass: "small" as const,
    priority: "standard" as const,
    packageDescription: "2 dresses",
    externalReference: null,
    ...overrides,
  });

  it("refuses requests until the business is approved and the city is open", async () => {
    await expect(logistics.quoteDelivery(owner, orgId, request(), "req")).rejects.toThrow(/approved/);
    await orgs.reviewBusiness(admin, orgId, { decision: "approve", note: null }, "req");
    await sql`update geo.cities set status = 'planned' where id = ${ibadanId}`;
    await expect(logistics.quoteDelivery(owner, orgId, request(), "req")).rejects.toThrow(/not opened/);
  });

  it("will not open a city without an area and prices", async () => {
    const hasArea = await sql`select 1 from geo.service_areas where city_id = ${ibadanId} and is_active`;
    if (hasArea.length === 0) {
      await expect(geo.setCityStatus(admin, ibadanId, "pilot", "req")).rejects.toThrow(/delivery area and prices/);
    }
  });

  it("requires a fresh second factor to change prices", async () => {
    const stale = { ...admin, mfaVerifiedAt: new Date(Date.now() - 60 * 60 * 1000) };
    await expect(
      pricing.savePriceSettings(stale, ibadanId, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: null, expressSurchargeMinor: null, largeSurchargeMinor: null, bulkySurchargeMinor: null }, "req"),
    ).rejects.toThrow(/authenticator code again/);
  });

  it("lets the admin set the area and prices, and open the city", async () => {
    await geo.setDeliveryArea(admin, ibadanId, { latitude: 7.3775, longitude: 3.947, radiusKm: 25 }, "req");
    const first = await pricing.savePriceSettings(admin, ibadanId, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: 600_000n, expressSurchargeMinor: 70_000n, largeSurchargeMinor: 40_000n, bulkySurchargeMinor: null }, "req");
    const second = await pricing.savePriceSettings(admin, ibadanId, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: 600_000n, expressSurchargeMinor: 70_000n, largeSurchargeMinor: 40_000n, bulkySurchargeMinor: null }, "req");
    expect(second.version).toBe(first.version + 1);
    const active = await sql`select 1 from pricing.rule_sets where city_id = ${ibadanId} and status = 'active'`;
    expect(active).toHaveLength(1);
    await geo.setCityStatus(admin, ibadanId, "pilot", "req");
    const [area] = (await geo.listCitiesForAdmin(admin)).filter((c) => c.id === ibadanId);
    expect(area?.deliveryArea?.radiusKm).toBeCloseTo(25, 0);
  });

  let quoteId = "";

  it("quotes a price on the server with an itemised breakdown", async () => {
    const q = await logistics.quoteDelivery(owner, orgId, request(), "req");
    quoteId = q.quoteId;
    // ~5.9 km straight line x 1.35 = ~8 km: 500 + 8 x 150 = ~1,700 naira
    const total = Number(q.total.amount_minor) / 100;
    expect(total).toBeGreaterThan(1_500);
    expect(total).toBeLessThan(2_000);
    const sum = q.lines.reduce((s, l) => s + BigInt(l.amount.amount_minor), 0n);
    expect(sum.toString()).toBe(q.total.amount_minor);
  });

  it("refuses drop-offs outside the delivery area", async () => {
    await expect(logistics.quoteDelivery(owner, orgId, request(OYO_TOWN), "req")).rejects.toThrow(/outside the area/);
  });

  it("will not use a quote for different delivery details", async () => {
    await expect(logistics.createDeliveryRequest(owner, orgId, quoteId, request({ sizeClass: "large" }), "req")).rejects.toThrow(/changed after the price/);
  });

  it("creates the delivery once, even if confirm is pressed twice", async () => {
    const a = await logistics.createDeliveryRequest(owner, orgId, quoteId, request(), "req");
    const b = await logistics.createDeliveryRequest(owner, orgId, quoteId, request(), "req");
    expect(b.reference).toBe(a.reference);
    const detail = await logistics.getOrganizationDelivery(owner, orgId, a.reference);
    expect(detail.status).toBe("searching_for_driver");
    expect(detail.pickupCode).toMatch(/^\d{4}$/);
    expect(detail.dropoffCode).toMatch(/^\d{4}$/);
    expect(detail.pickupCode).not.toBe(detail.dropoffCode);
    expect(detail.stops.map((s) => s.kind)).toEqual(["pickup", "dropoff"]);
    expect(detail.history.map((h) => h.status)).toEqual(["pending", "searching_for_driver"]);
    const list = await logistics.listOrganizationDeliveries(owner, orgId);
    expect(list.filter((d) => d.reference === a.reference)).toHaveLength(1);
  });

  it("blocks duplicate requests for the same outside order number", async () => {
    const ref = `WA-${crypto.randomUUID().slice(0, 6)}`;
    const q1 = await logistics.quoteDelivery(owner, orgId, request({ externalReference: ref }), "req");
    await logistics.createDeliveryRequest(owner, orgId, q1.quoteId, request({ externalReference: ref }), "req");
    const q2 = await logistics.quoteDelivery(owner, orgId, request({ externalReference: ref }), "req");
    await expect(logistics.createDeliveryRequest(owner, orgId, q2.quoteId, request({ externalReference: ref }), "req")).rejects.toThrow(/already requested/);
  });

  it("keeps other businesses out", async () => {
    const stranger: Actor = { ...owner, userId: crypto.randomUUID(), memberships: [] };
    await expect(logistics.quoteDelivery(stranger, orgId, request(), "req")).rejects.toThrow();
    await expect(logistics.listOrganizationDeliveries(stranger, orgId)).rejects.toThrow();
  });
});
