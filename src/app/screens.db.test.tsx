import { renderToString } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Renders the signed-in screens against a real database, with only the
 * session mocked, to catch runtime errors that type checks cannot. Three
 * separate people, as in real life: a business owner, a rider and an admin.
 * Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

const who: { userId: string; actor: Actor | null } = { userId: "", actor: null };

vi.mock("@/modules/identity/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/identity/server")>()),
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
  usePathname: () => "/",
}));
// Pages schedule text sending with after(), which needs a live request; not in these renders.
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/platform/supabase", () => ({
  supabaseServer: async () => ({ auth: { mfa: { listFactors: async () => ({ data: { totp: [], all: [] } }) } } }),
}));

describe.skipIf(!url)("signed-in screens render (database)", () => {
  const ownerId = crypto.randomUUID();
  const riderId = crypto.randomUUID();
  const adminId = crypto.randomUUID();
  const newcomerId = crypto.randomUUID();
  let slug = "";
  let orgId = "";
  let branchId = "";
  let reference = "";
  let sql: import("@/platform/db").Sql;

  const as = async (userId: string) => {
    const { buildActor } = await import("@/modules/identity");
    const { loadActorRows } = await import("@/modules/identity/actor-repository");
    who.userId = userId;
    who.actor = buildActor(await loadActorRows(userId), new Date());
    return who.actor;
  };
  const render = async (element: Promise<React.ReactNode> | React.ReactNode) => renderToString(<>{await element}</>).replaceAll("<!-- -->", "");
  /** Where a page redirected to (Next.js throws a special error carrying the target). */
  const redirectOf = async (element: Promise<unknown>) => {
    try {
      await element;
    } catch (error) {
      const digest = (error as { digest?: string }).digest ?? "";
      if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
      throw error;
    }
    return null;
  };

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    for (const [id, name] of [[ownerId, "Owner"], [riderId, "Rider"], [adminId, "Admin"], [newcomerId, "New"]] as const) {
      await sql`insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
                values (${id}, ${`screens-${id.slice(0, 8)}@example.com`}, now(), ${sql.json({ display_name: `Screen ${name}` })})`;
    }
    await sql`insert into identity.platform_role_grants (user_id, role_code) values (${adminId}, 'super_admin')`;
  });

  it("a new person chooses between business and rider", async () => {
    await as(newcomerId);
    const { default: Home } = await import("./home/page");
    expect(await redirectOf(Home())).toBe("/start");
    const { default: Start } = await import("./start/page");
    const html = await render(Start());
    expect(html).toContain("I have a business");
    expect(html).toContain("I want to deliver");
  });

  it("a business owner registers and waits for approval", async () => {
    await as(ownerId);
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    const { default: NewBusiness } = await import("./business/new/page");
    expect(await render(NewBusiness())).toContain("Restaurant");
    const { registerBusiness } = await import("@/modules/organizations/server");
    ({ slug } = await registerBusiness(
      ownerId,
      { businessName: "Screen Test Foods", vendorType: "restaurant", sellsOnMarketplace: false, usesLogistics: true, branchName: "Dugbe", cityId: city!.id, line1: "3 Dugbe Road", area: "Dugbe", landmark: "Beside the bank", phone: "+2348030001111", latitude: 7.3886, longitude: 3.8912, accuracyM: 20 },
      "req_screens",
    ));
    const [org] = await sql<{ id: string; branch: string }[]>`
      select o.id, (select id from org.vendor_branches b where b.organization_id = o.id limit 1) as branch from org.organizations o where o.slug = ${slug}`;
    orgId = org!.id;
    branchId = org!.branch;
    await as(ownerId);

    const { default: Home } = await import("./home/page");
    expect(await redirectOf(Home())).toBe(`/business/${slug}`);
    const { default: BusinessLayout } = await import("./business/[slug]/layout");
    const { default: BusinessHome } = await import("./business/[slug]/page");
    const page = await render(
      BusinessLayout({ params: Promise.resolve({ slug }), children: await BusinessHome({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({ registered: "1" }) } as never) } as never),
    );
    expect(page).toContain("Screen Test Foods");
    expect(page).toContain("Not verified yet");
    expect(page).toContain("Request a delivery");
    expect(page).toContain("Branches");
    const { default: Branches } = await import("./business/[slug]/branches/page");
    expect(await render(Branches({ params: Promise.resolve({ slug }) } as never))).toContain("Beside the bank");
    const { default: Account } = await import("./account/page");
    expect(await render(Account({ searchParams: Promise.resolve({}) } as never))).toContain("Business");

    // One role per account: the owner can't also apply as a rider.
    const { default: RiderApply } = await import("./rider/apply/page");
    expect(await render(RiderApply())).toContain("This is a business account");
  });

  it("a rider applies and waits for approval", async () => {
    await as(riderId);
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    const { default: RiderApply } = await import("./rider/apply/page");
    expect(await render(RiderApply())).toContain("Ride with QuickReach");
    const { applyAsRider } = await import("@/modules/fleet/server");
    await applyAsRider(riderId, { phone: "+2348030002222", cityId: city!.id, vehicleType: "motorcycle", plateNumber: `SCR-${riderId.slice(0, 5).toUpperCase()}`, make: null, model: null, color: "Red" }, "req_screens");
    await as(riderId);
    const { default: Home } = await import("./home/page");
    expect(await redirectOf(Home())).toBe("/rider");
    const { default: RiderPage } = await import("./rider/page");
    const pendingPage = await render(RiderPage({ searchParams: Promise.resolve({}) } as never));
    expect(pendingPage).toContain("Waiting for approval");
    expect(pendingPage).toContain("Upload your documents");
    expect(pendingPage).toContain("Motorcycle papers");
    const { default: NewBusiness } = await import("./business/new/page");
    expect(await render(NewBusiness())).toContain("This is a rider account");
  });

  it("the admin approves both, opens the city, and can't be a business or rider", async () => {
    const admin = await as(adminId);
    const { default: Home } = await import("./home/page");
    expect(await redirectOf(Home())).toBe("/ops");
    const { default: OpsBusinesses } = await import("./ops/businesses/page");
    expect(await render(OpsBusinesses({ searchParams: Promise.resolve({}) } as never))).toContain("Screen Test Foods");
    const { default: OpsRiders } = await import("./ops/riders/page");
    expect(await render(OpsRiders({ searchParams: Promise.resolve({}) } as never))).toContain("0803 000 2222");
    const { default: Overview } = await import("./ops/page");
    expect(await render(Overview())).toContain("waiting for review");

    const { reviewBusiness } = await import("@/modules/organizations/server");
    await reviewBusiness(admin, orgId, { decision: "approve", note: null }, "req_screens");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${riderId}`;
    const { reviewRider } = await import("@/modules/fleet/server");
    await reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req_screens");

    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    const geo = await import("@/modules/geo/server");
    const pricing = await import("@/modules/pricing/server");
    await geo.setDeliveryArea(admin, city!.id, { latitude: 7.3775, longitude: 3.947, radiusKm: 25 }, "req_screens");
    await pricing.savePriceSettings(admin, city!.id, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: null, expressSurchargeMinor: null, largeSurchargeMinor: null, bulkySurchargeMinor: null }, "req_screens");
    await geo.setCityStatus(admin, city!.id, "pilot", "req_screens");
    const { default: Cities } = await import("./ops/cities/page");
    expect(await render(Cities())).toContain("Ibadan");
    const { default: CityPage } = await import("./ops/cities/[slug]/page");
    expect(await render(CityPage({ params: Promise.resolve({ slug: "ibadan" }) } as never))).toContain("500");

    const { default: RiderApply } = await import("./rider/apply/page");
    expect(await render(RiderApply())).toContain("This is a QuickReach admin account");
    const { default: Account } = await import("./account/page");
    expect(await render(Account({ searchParams: Promise.resolve({}) } as never))).toContain("QuickReach admin");
  });

  it("the business requests a delivery and sees its progress", async () => {
    const owner = await as(ownerId);
    const { default: NewDelivery } = await import("./business/[slug]/deliveries/new/page");
    expect(await render(NewDelivery({ params: Promise.resolve({ slug }) } as never))).toContain("Get price");
    const logistics = await import("@/modules/logistics/server");
    const input = {
      branchId,
      recipientName: "Tola Customer",
      recipientPhone: "+2348059998888",
      line1: "5 Dugbe Market Road",
      area: "Dugbe",
      landmark: "Beside the filling station",
      instructions: null,
      latitude: 7.3986,
      longitude: 3.8812,
      accuracyM: 20,
      sizeClass: "small" as const,
      priority: "standard" as const,
      packageDescription: "2 dresses",
      externalReference: null,
    };
    const quote = await logistics.quoteDelivery(owner, orgId, input, "req_screens");
    ({ reference } = await logistics.createDeliveryRequest(owner, orgId, quote.quoteId, input, "req_screens"));

    const { default: BusinessHome } = await import("./business/[slug]/page");
    const home = await render(BusinessHome({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) } as never));
    expect(home).toContain("Request a delivery");
    expect(home).toContain("In progress");
    expect(home).toContain("Tola Customer");
    const { default: DeliveryPage } = await import("./business/[slug]/deliveries/[reference]/page");
    const detail = await render(DeliveryPage({ params: Promise.resolve({ slug, reference }), searchParams: Promise.resolve({ created: "1" }) } as never));
    expect(detail).toContain("To Tola Customer");
    expect(detail).toContain("2 dresses");
    expect(detail).toContain("Booked");
    expect(detail).toContain("Cancel this delivery");
  });

  it("the rider takes the job; business and admin see it", async () => {
    const rider = await as(riderId);
    const { default: RiderPage } = await import("./rider/page");
    const renderRider = () => render(RiderPage({ searchParams: Promise.resolve({}) } as never));
    expect(await renderRider()).toContain("Go online");
    const logistics = await import("@/modules/logistics/server");
    await logistics.setRiderOnline(rider, true, "req_screens");
    const board = await renderRider();
    expect(board).toContain("Jobs waiting");
    expect(board).toContain("Accept job");

    await logistics.acceptJob(rider, reference, "req_screens");
    const job = await renderRider();
    expect(job).toContain("Step 1 of 2");
    expect(job).toContain("Pickup code");

    await as(ownerId);
    const { default: DeliveryPage } = await import("./business/[slug]/deliveries/[reference]/page");
    const withRider = await render(DeliveryPage({ params: Promise.resolve({ slug, reference }), searchParams: Promise.resolve({}) } as never));
    expect(withRider).toContain("Your rider");
    expect(withRider).toContain("Tracking link for your customer");
    const [{ token } = { token: "" }] = await sql<{ token: string }[]>`select tracking_token as token from logistics.deliveries where reference = ${reference}`;
    const { default: Tracking } = await import("./t/[token]/page");
    const tracking = await render(Tracking({ params: Promise.resolve({ token }) } as never));
    expect(tracking).toContain("A rider is on the way to collect your package");
    expect(tracking).toContain("Screen Test Foods");
    expect(tracking).not.toContain("0805 999 8888");

    await as(adminId);
    const { default: OpsDeliveries } = await import("./ops/deliveries/page");
    const ops = await render(OpsDeliveries({ searchParams: Promise.resolve({}) } as never));
    expect(ops).toContain("Screen Test Foods");
    expect(ops).toContain("Remove rider");

    await as(riderId);
    const [{ pickup_code } = { pickup_code: "" }] = await sql<{ pickup_code: string }[]>`
      select c.pickup_code from logistics.delivery_codes c join logistics.deliveries d on d.id = c.delivery_id where d.reference = ${reference}`;
    await logistics.confirmPickup(who.actor!, reference, pickup_code, "req_screens");
    const step2 = await renderRider();
    expect(step2).toContain("Step 2 of 2");
    expect(step2).toContain("5 Dugbe Market Road");

    const [{ dropoff_code } = { dropoff_code: "" }] = await sql<{ dropoff_code: string }[]>`
      select c.dropoff_code from logistics.delivery_codes c join logistics.deliveries d on d.id = c.delivery_id where d.reference = ${reference}`;
    await logistics.confirmDropoff(who.actor!, reference, dropoff_code, "req_screens");
    const done = await render(RiderPage({ searchParams: Promise.resolve({ delivered: reference }) } as never));
    expect(done).toContain("Delivered. Well done!");
    expect(done).toContain("You earned");
    const { default: History } = await import("./rider/history/page");
    const history = await render(History());
    expect(history).toContain("Delivered");
    expect(history).toContain("Screen Test Foods");
    const { default: Earnings } = await import("./rider/earnings/page");
    const earnings = await render(Earnings());
    expect(earnings).toContain("QuickReach owes you");
    expect(earnings).toContain("Screen Test Foods");

    await as(adminId);
    const { default: Money } = await import("./ops/money/page");
    const moneyPage = await render(Money());
    expect(moneyPage).toContain("Kept today");
    expect(moneyPage).toContain("Day by day");
    const { default: Payouts } = await import("./ops/payouts/page");
    const payouts = await render(Payouts());
    expect(payouts).toContain("Screen Rider");
    expect(payouts).toContain("Record payment");
  });
});
