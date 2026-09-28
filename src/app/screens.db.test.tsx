import { renderToString } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Renders the signed-in screens against a real database, with the session
 * mocked, to catch runtime errors that type checks cannot. Skipped without
 * TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

const who: { userId: string; actor: Actor | null } = { userId: "", actor: null };

vi.mock("@/modules/identity/server", () => ({
  getSession: async () => ({ userId: who.userId, email: null, assuranceLevel: "aal2", mfaVerifiedAt: new Date() }),
  requireSession: async () => ({ userId: who.userId, email: null, assuranceLevel: "aal2", mfaVerifiedAt: new Date() }),
  requirePlatformStaff: async () => ({ session: { userId: who.userId }, actor: who.actor }),
  getActor: async () => who.actor,
  getProfile: async () => ({ displayName: "Test Person", email: "test@example.com", status: "active" }),
}));
// Rendered outside Next's app router, so give client components a router stub.
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} }),
}));
vi.mock("@/platform/supabase", () => ({
  supabaseServer: async () => ({ auth: { mfa: { listFactors: async () => ({ data: { totp: [], all: [] } }) } } }),
}));

describe.skipIf(!url)("signed-in screens render (database)", () => {
  const ownerId = crypto.randomUUID();
  let slug = "";

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    const sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    await sql`insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
              values (${ownerId}, ${`screens-${ownerId.slice(0, 8)}@example.com`}, now(), '{"display_name":"Screen Owner"}')`;
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    const { registerBusiness } = await import("@/modules/organizations/server");
    ({ slug } = await registerBusiness(
      ownerId,
      {
        businessName: "Screen Test Foods",
        vendorType: "restaurant",
        sellsOnMarketplace: false,
        usesLogistics: true,
        branchName: "Dugbe",
        cityId: city!.id,
        line1: "3 Dugbe Road",
        area: "Dugbe",
        landmark: "Beside the bank",
        phone: "+2348030001111",
        latitude: 7.3886,
        longitude: 3.8912,
        accuracyM: 20,
      },
      "req_screens",
    ));
    const { applyAsRider } = await import("@/modules/fleet/server");
    await applyAsRider(ownerId, { phone: "+2348030002222", cityId: city!.id, vehicleType: "motorcycle", plateNumber: `SCR-${ownerId.slice(0, 5).toUpperCase()}`, make: null, model: null, color: null }, "req_screens");
    const { buildActor } = await import("@/modules/identity");
    const { loadActorRows } = await import("@/modules/identity/actor-repository");
    who.userId = ownerId;
    who.actor = buildActor(await loadActorRows(ownerId), new Date());
  });

  const render = async (element: Promise<React.ReactNode> | React.ReactNode) => renderToString(<>{await element}</>);

  it("account page lists the business and rider application", async () => {
    const { default: AccountPage } = await import("./account/page");
    const html = await render(AccountPage({ searchParams: Promise.resolve({}) } as never));
    expect(html).toContain("Screen Test Foods");
    expect(html).toContain("Awaiting review");
    expect(html).toContain("Your rider application");
  });

  it("business page shows status and branch", async () => {
    const { default: BusinessPage } = await import("./business/[slug]/page");
    const html = await render(BusinessPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({ registered: "1" }) } as never));
    expect(html).toContain("What happens next");
    expect(html).toContain("Beside the bank");
    expect(html).toContain("Add another branch");
  });

  it("registration and rider forms render with real options", async () => {
    const { default: NewBusiness } = await import("./business/new/page");
    expect(await render(NewBusiness())).toContain("Restaurant");
    const { default: RiderPage } = await import("./rider/page");
    expect(await render(RiderPage({ searchParams: Promise.resolve({}) } as never))).toContain("What happens next");
  });

  it("admin queues show the applications to a platform admin", async () => {
    who.actor = { ...who.actor!, platformRoles: [{ role: "super_admin", cityIds: null }] };
    const { default: OpsBusinesses } = await import("./ops/businesses/page");
    const biz = await render(OpsBusinesses({ searchParams: Promise.resolve({}) } as never));
    expect(biz).toContain("Screen Test Foods");
    expect(biz).toContain("Check the pin on a map");
    const { default: OpsRiders } = await import("./ops/riders/page");
    expect(await render(OpsRiders({ searchParams: Promise.resolve({}) } as never))).toContain("0803 000 2222");
    const { default: Overview } = await import("./ops/page");
    expect(await render(Overview())).toContain("waiting for review");
  });

  it("city settings and delivery screens render once the city is open", async () => {
    const sql = (await import("@/platform/db")).db();
    const [org] = await sql<{ id: string; branch: string }[]>`
      select o.id, (select id from org.vendor_branches b where b.organization_id = o.id limit 1) as branch
      from org.organizations o where o.slug = ${slug}`;
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    const admin = who.actor!;
    const { reviewBusiness } = await import("@/modules/organizations/server");
    await reviewBusiness(admin, org!.id, { decision: "approve", note: null }, "req_screens");
    const geo = await import("@/modules/geo/server");
    const pricing = await import("@/modules/pricing/server");
    await geo.setDeliveryArea(admin, city!.id, { latitude: 7.3775, longitude: 3.947, radiusKm: 25 }, "req_screens");
    await pricing.savePriceSettings(admin, city!.id, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: null, expressSurchargeMinor: null, largeSurchargeMinor: null, bulkySurchargeMinor: null }, "req_screens");
    await geo.setCityStatus(admin, city!.id, "pilot", "req_screens");

    const { default: Cities } = await import("./ops/cities/page");
    expect(await render(Cities())).toContain("Ibadan");
    const { default: CityPage } = await import("./ops/cities/[slug]/page");
    const cityHtml = await render(CityPage({ params: Promise.resolve({ slug: "ibadan" }) } as never));
    expect(cityHtml).toContain("500");

    const { buildActor } = await import("@/modules/identity");
    const { loadActorRows } = await import("@/modules/identity/actor-repository");
    who.actor = buildActor(await loadActorRows(ownerId), new Date());
    const { default: NewDelivery } = await import("./business/[slug]/deliveries/new/page");
    expect(await render(NewDelivery({ params: Promise.resolve({ slug }) } as never))).toContain("Get price");

    const logistics = await import("@/modules/logistics/server");
    const input = {
      branchId: org!.branch,
      recipientName: "Tola Customer",
      recipientPhone: "+2348059998888",
      line1: "5 Dugbe Market Road",
      area: "Dugbe",
      landmark: "Beside the filling station",
      instructions: null,
      latitude: 7.3886,
      longitude: 3.8912,
      accuracyM: 20,
      sizeClass: "small" as const,
      priority: "standard" as const,
      packageDescription: "2 dresses",
      externalReference: null,
    };
    const quote = await logistics.quoteDelivery(who.actor!, org!.id, input, "req_screens");
    const { reference } = await logistics.createDeliveryRequest(who.actor!, org!.id, quote.quoteId, input, "req_screens");

    const { default: DeliveryPage } = await import("./business/[slug]/deliveries/[reference]/page");
    const detail = await render(DeliveryPage({ params: Promise.resolve({ slug, reference }), searchParams: Promise.resolve({ created: "1" }) } as never));
    expect(detail).toContain("Tola Customer");
    expect(detail).toContain("2 dresses");
    const { default: BusinessPage } = await import("./business/[slug]/page");
    const biz = await render(BusinessPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) } as never));
    expect(biz).toContain("Request a delivery");
    expect(biz).toContain(reference);
    lastReference = reference;
  });

  let lastReference = "";

  it("rider screens show open jobs and walk through the current job", async () => {
    const sql = (await import("@/platform/db")).db();
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${ownerId}`;
    const admin: Actor = { userId: ownerId, platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };
    const { reviewRider } = await import("@/modules/fleet/server");
    await reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req_screens");
    const { buildActor } = await import("@/modules/identity");
    const { loadActorRows } = await import("@/modules/identity/actor-repository");
    who.actor = buildActor(await loadActorRows(ownerId), new Date());

    const { default: RiderPage } = await import("./rider/page");
    const renderRider = () => render(RiderPage({ searchParams: Promise.resolve({}) } as never));
    expect(await renderRider()).toContain("Go online");

    const logistics = await import("@/modules/logistics/server");
    await logistics.setRiderOnline(who.actor!, true, "req_screens");
    const board = await renderRider();
    expect(board).toContain("Jobs waiting");
    expect(board).toContain("Accept job");

    await logistics.acceptJob(who.actor!, lastReference, "req_screens");
    const job = await renderRider();
    expect(job).toContain("Step 1 of 2");
    expect(job).toContain("Pickup code");
    expect(job).toContain("I can&#x27;t do this job");

    const { default: DeliveryPage } = await import("./business/[slug]/deliveries/[reference]/page");
    const detail = await render(DeliveryPage({ params: Promise.resolve({ slug, reference: lastReference }), searchParams: Promise.resolve({}) } as never));
    expect(detail).toContain("Your rider");
    expect(detail).toContain("Cancel this delivery");

    const [{ pickup_code } = { pickup_code: "" }] = await sql<{ pickup_code: string }[]>`
      select c.pickup_code from logistics.delivery_codes c join logistics.deliveries d on d.id = c.delivery_id where d.reference = ${lastReference}`;
    await logistics.confirmPickup(who.actor!, lastReference, pickup_code, "req_screens");
    const step2 = await renderRider();
    expect(step2).toContain("Step 2 of 2");
    expect(step2).toContain("5 Dugbe Market Road");
    expect(step2).toContain("2 dresses");
  });
});
