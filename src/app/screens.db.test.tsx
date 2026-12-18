import { createHmac } from "node:crypto";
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
  getSession: async () => (who.userId ? { userId: who.userId, email: null, assuranceLevel: "aal2", mfaVerifiedAt: new Date() } : null),
  requireSession: async () => ({ userId: who.userId, email: null, assuranceLevel: "aal2", mfaVerifiedAt: new Date() }),
  requirePlatformStaff: async () => ({ session: { userId: who.userId }, actor: who.actor }),
  getActor: async () => who.actor,
  getProfile: async () => ({ displayName: "Test Person", email: "test@example.com", status: "active" }),
}));
// OAuth provider discovery is async and outside the database screen-rendering scope.
vi.mock("@/app/(auth)/_components/social-buttons", () => ({ SocialButtons: () => null }));
// Rendered outside Next's app router, so give client components a router stub.
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} }),
  usePathname: () => "/",
}));
// Pages schedule text sending with after(), which needs a live request; not in these renders.
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
// No request here either: no cookies (so the light/dark choice is "like my phone").
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/platform/supabase", () => ({
  supabaseServer: async () => ({ auth: { mfa: { listFactors: async () => ({ data: { totp: [], all: [] } }) } } }),
}));

describe.skipIf(!url)("signed-in screens render (database)", () => {
  const ownerId = crypto.randomUUID();
  const riderId = crypto.randomUUID();
  const adminId = crypto.randomUUID();
  const newcomerId = crypto.randomUUID();
  const buyerId = crypto.randomUUID();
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
    for (const [id, name] of [[ownerId, "Owner"], [riderId, "Rider"], [adminId, "Admin"], [newcomerId, "New"], [buyerId, "Buyer"]] as const) {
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
    expect(html).toContain("I want to buy or send");
    // Google sign-up is offered before role selection; email sign-up can still choose a role.
    who.userId = ""; // signed out
    const { default: SignUp } = await import("./(auth)/sign-up/page");
    const choose = await render(SignUp({ searchParams: Promise.resolve({}) } as never));
    expect(choose).toContain("Continue with Google, or choose the type of account you want to create.");
    expect(choose).toContain("Create your account");
    expect(choose).toContain("/sign-up?as=rider");
    // (The page with the form also has the async Google button, which this simple renderer can't draw; the form itself is checked.)
    const { SignUpForm } = await import("./(auth)/_components/account-forms");
    expect(await render(<SignUpForm role="rider" />)).toContain('name="role" value="rider"');
    await as(newcomerId);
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
    const overview = await BusinessHome({ params: Promise.resolve({ slug }) } as never);
    const { default: BusinessDeliveries } = await import("./business/[slug]/deliveries/page");
    const deliveries = await BusinessDeliveries({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({ registered: "1" }) } as never);
    const page = await render(
      BusinessLayout({ params: Promise.resolve({ slug }), children: overview } as never),
    );
    expect(page).toContain("Screen Test Foods");
    expect(page).toContain("Verification in progress");
    expect(page).toContain("Manage your business");
    expect(await render(deliveries)).toContain("Not verified yet");
    expect(await render(deliveries)).toContain("Request a delivery");
    expect(page).toContain("Branches");
    const { default: Branches } = await import("./business/[slug]/branches/page");
    expect(await render(Branches({ params: Promise.resolve({ slug }) } as never))).toContain("Beside the bank");
    const { default: Account } = await import("./account/page");
    const { default: AccountLayout } = await import("./account/layout");
    const account = await render(Account({ searchParams: Promise.resolve({}) } as never));
    expect(account).toContain("Business");
    // The Account frame shows the business header, kept on screen while the page loads.
    const frame = await render(AccountLayout({ children: "page" } as never));
    expect(frame).toContain(">Business<");
    expect(frame).toContain('href="/home"');

    // One role per account: the owner can't also apply as a rider.
    const { default: RiderApply } = await import("./rider/apply/page");
    expect(await render(RiderApply())).toContain("This is a business account");
  });

  it("a rider applies and waits for approval", async () => {
    await as(riderId);
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    const { default: RiderApply } = await import("./rider/apply/page");
    expect(await render(RiderApply())).toContain("Ride with Dehlivar");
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
    expect(await render(OpsBusinesses({ searchParams: Promise.resolve({ view: "pending" }) } as never))).toContain("Screen Test Foods");
    expect(await render(OpsBusinesses({ searchParams: Promise.resolve({}) } as never))).toContain("Not verified yet (");
    const { default: OpsRiders } = await import("./ops/riders/page");
    expect(await render(OpsRiders({ searchParams: Promise.resolve({ view: "pending" }) } as never))).toContain("0803 000 2222");
    expect(await render(OpsRiders({ searchParams: Promise.resolve({}) } as never))).toContain("Waiting for review (");
    const { default: Overview } = await import("./ops/page");
    expect(await render(Overview())).toContain("waiting for review");

    const { reviewBusiness } = await import("@/modules/organizations/server");
    await reviewBusiness(admin, orgId, { decision: "approve", note: null }, "req_screens");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${riderId}`;
    await sql`update fleet.drivers set profile_photo_path = ${driver!.id + "/profile-fixture.jpg"} where id = ${driver!.id}`;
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
    expect(await render(RiderApply())).toContain("This is a Dehlivar admin account");
    const { default: Account } = await import("./account/page");
    expect(await render(Account({ searchParams: Promise.resolve({}) } as never))).toContain("Dehlivar admin");
    const { default: AccountLayout } = await import("./account/layout");
    expect(await render(AccountLayout({ children: "page" } as never))).toContain(">Admin<");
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
    const home = await render(BusinessHome({ params: Promise.resolve({ slug }) } as never));
    expect(home).toContain("Overview");
    // The new job is looking for a rider: the home counts it as active, and nothing is waiting for payment.
    const text = home.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("1 Active deliveries");
    expect(text).toContain("0 Waiting for payment");
    expect(text).not.toContain("waiting for payment before a rider is sent");
    const { default: BusinessDeliveries } = await import("./business/[slug]/deliveries/page");
    const deliveryList = await render(BusinessDeliveries({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) } as never));
    expect(deliveryList).toContain("Request a delivery");
    expect(deliveryList).toContain("In progress");
    expect(deliveryList).toContain("Tola Customer");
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
    expect(job).toContain("I&#x27;ve arrived at pickup");
    expect(job).not.toContain("Pickup code");

    await as(ownerId);
    const { default: DeliveryPage } = await import("./business/[slug]/deliveries/[reference]/page");
    const withRider = await render(DeliveryPage({ params: Promise.resolve({ slug, reference }), searchParams: Promise.resolve({}) } as never));
    expect(withRider).toContain("Your rider");
    expect(withRider).toContain("Tracking link for your customer");
    // No SMS provider in tests: the page must not promise a text, and asks the business to send the link.
    expect(withRider).not.toContain("we also text it");
    expect(withRider).toContain("we can&#x27;t text it to them yet");
    const [{ token } = { token: "" }] = await sql<{ token: string }[]>`select tracking_token as token from logistics.deliveries where reference = ${reference}`;
    const { default: Tracking } = await import("./t/[token]/page");
    const tracking = await render(Tracking({ params: Promise.resolve({ token }) } as never));
    expect(tracking).toContain("A rider is on the way to collect your package");
    expect(tracking).toContain("Screen Test Foods");
    expect(tracking).not.toContain("0805 999 8888");

    await as(adminId);
    const { default: OpsDeliveries } = await import("./ops/deliveries/page");
    const ops = await render(OpsDeliveries({ searchParams: Promise.resolve({ view: "open" }) } as never));
    expect(ops).toContain("Screen Test Foods");
    expect(ops).toContain("Remove rider");

    await as(riderId);
    const [{ pickup_code } = { pickup_code: "" }] = await sql<{ pickup_code: string }[]>`
      select c.pickup_code from logistics.delivery_codes c join logistics.deliveries d on d.id = c.delivery_id where d.reference = ${reference}`;
    await logistics.arriveAtPickup(who.actor!, reference, "req_screens");
    const arrived = await renderRider();
    expect(arrived).toContain("Pickup code");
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
    expect(history).toContain(`/rider/history/${reference}`);
    const thisWeek = await render(History({ searchParams: Promise.resolve({ period: "week", show: "delivered" }) }));
    expect(thisWeek).toContain(reference);
    const noneHandedBack = await render(History({ searchParams: Promise.resolve({ show: "handed_back" }) }));
    expect(noneHandedBack).toContain("No jobs match these filters");
    const { default: JobPage } = await import("./rider/history/[reference]/page");
    const jobText = (await render(JobPage({ params: Promise.resolve({ reference }) } as never))).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(jobText).toContain("You earned");
    expect(jobText).toContain("What happened");
    expect(jobText).toContain("Delivered");
    expect(jobText).toContain("Something wrong with this job?");
    const jobHtml = await render(JobPage({ params: Promise.resolve({ reference }) } as never));
    expect(jobHtml).toContain(`/help?topic=delivery_issue&amp;ref=${reference}#message`);
    expect(jobHtml).toContain(`/help?topic=payment_issue&amp;ref=${reference}#message`);
    const { default: HelpPage } = await import("./help/page");
    const prefilled = await render(HelpPage({ searchParams: Promise.resolve({ topic: "delivery_issue", ref: reference.toLowerCase() }) }));
    expect(prefilled).toContain(`value="${reference}"`);
    expect(prefilled).toMatch(/<option value="delivery_issue" selected/);
    const junk = await render(HelpPage({ searchParams: Promise.resolve({ topic: "drop_table", ref: "<script>" }) }));
    expect(junk).not.toContain("drop_table");
    expect(junk).not.toContain("&lt;script&gt;");
    const support = await import("@/modules/support/server");
    const ticket = await support.openTicket(riderId, { topic: "delivery_issue", message: "The gate was locked at the drop-off.", reference }, "req_screens");
    expect((await support.getMyTicket(riderId, ticket.reference)).linkedTo).toBe(reference);
    const { default: Busy } = await import("./rider/busy/page");
    const busyText = (await render(Busy())).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(busyText).toContain("Busy areas");
    expect(busyText).toContain("Waiting for a rider now");
    expect(busyText).toMatch(/Usually busy from (midnight|noon|\d{1,2}(am|pm)) to (midnight|noon|\d{1,2}(am|pm))/);
    const { default: Documents } = await import("./rider/documents/page");
    const docsText = (await render(Documents())).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(docsText).toContain("Your documents");
    expect(docsText).toContain("How checking works");
    const { default: Earnings } = await import("./rider/earnings/page");
    const earnings = await render(Earnings());
    expect(earnings).toContain("Withdrawable balance");
    expect(earnings).toContain("Bank withdrawals are not enabled yet"); // no Paystack keys in this test
    expect(earnings).toContain("Your balance remains recorded safely in Dehlivar.");
    expect(earnings).toContain("Screen Test Foods");
    expect(earnings).toContain("How your pay works");
    expect(earnings).toContain("Last 7 days");
    expect(earnings).toContain('href="/rider/statement"');
    const { default: Statement } = await import("./rider/statement/page");
    const statementText = (await render(Statement())).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(statementText).toContain("Weekly statement");
    expect(statementText).toContain("this week, so far");
    expect(statementText).toContain("Earned (1 paid job)");
    expect(statementText).toContain("Day by day");
    expect(statementText).toContain("No withdrawals this week.");
    expect(statementText).toContain("Save or print");
    const doneText = done.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(doneText).toContain("Earned today");
    expect(doneText).toMatch(/1 job · this week/);
    const { default: Stats } = await import("./rider/stats/page");
    const statsText = (await render(Stats())).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(statsText).toContain("Your stats");
    expect(statsText).toContain("Acceptance");
    expect(statsText).toMatch(/1 accepted · 0 declined · 0 missed/);
    expect(statsText).toContain("Deliveries done");

    await as(adminId);
    const { default: Money } = await import("./ops/money/page");
    const moneyPage = await render(Money());
    expect(moneyPage).toContain("Kept today");
    expect(moneyPage).toContain("Day by day");
    const { default: Payouts } = await import("./ops/payouts/page");
    const payouts = await render(Payouts());
    expect(payouts).toContain("Screen Rider");
    expect(payouts).toContain("withdraw it to their own bank account themselves");
    expect(payouts).toContain("Paid this rider outside the app? Record it");
  });

  it("a customer orders from a shop; the business accepts; the admin sees what's owed", async () => {
    const owner = await as(ownerId);
    const catalog = await import("@/modules/catalog/server");
    await catalog.saveProduct(owner, orgId, null, { name: "Screen Test Amala", description: "With ewedu", price: "1800", sizeClass: "small", active: true }, "req_screens");
    await catalog.saveShopHours(owner, orgId, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" })), "req_screens");
    const { default: Products } = await import("./business/[slug]/products/page");
    const products = await render(Products({ params: Promise.resolve({ slug }) } as never));
    expect(products).toContain("Your shop is open now");
    expect(products).toContain("Mon to Sun, open all day");
    expect(products).toContain("Screen Test Amala");

    await as(buyerId);
    const { default: Shops } = await import("./shop/page");
    expect(await render(Shops({ searchParams: Promise.resolve({}) } as never))).toContain("Start shopping");
    const orders = await import("@/modules/orders/server");
    await orders.becomeCustomer(buyerId, "req_screens");
    const buyer = await as(buyerId);
    // A removed business membership must return a dual-role customer to shopping, not a 404.
    const { default: BusinessLayout } = await import("./business/[slug]/layout");
    expect(await redirectOf(BusinessLayout({ params: Promise.resolve({ slug }), children: null } as never))).toBe("/shop");
    const { default: Home } = await import("./home/page");
    expect(await redirectOf(Home())).toBe("/shop");
    expect(await render(Shops({ searchParams: Promise.resolve({ q: "amala" }) } as never))).toContain("Screen Test Foods");
    const { default: ShopPage } = await import("./shop/[slug]/page");
    const soldOut = await catalog.saveProduct(owner, orgId, null, { name: "Screen Test Moin", description: null, price: "500", sizeClass: "small", active: true }, "req_screens");
    await catalog.setProductSoldOut(owner, orgId, soldOut.id, true, "req_screens");
    const shop = await render(ShopPage({ params: Promise.resolve({ slug }) } as never));
    expect(shop).toContain("Screen Test Amala");
    expect(shop).toContain("Screen Test Moin");
    expect(shop).toContain("Sold out");
    expect(shop).toContain("Add");
    const { default: NewBusiness } = await import("./business/new/page");
    expect(await render(NewBusiness())).toContain("This is a shopping account");

    // Pay through a stand-in Paystack.
    const secret = "sk_test_screens";
    vi.stubEnv("PAYSTACK_SECRET_KEY", secret);
    vi.stubEnv("PAYSTACK_PUBLIC_KEY", "pk_test_screens");
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { reference?: string };
      return new Response(JSON.stringify({ status: true, message: "ok", data: { authorization_url: `https://checkout.paystack.com/${body.reference ?? ""}` } }), { status: 200 });
    });
    try {
      const [{ variant } = { variant: "" }] = await sql<{ variant: string }[]>`
        select v.id as variant from catalog.product_variants v join catalog.products p on p.id = v.product_id where p.organization_id = ${orgId} and p.name = 'Screen Test Amala'`;
      const input = { shopSlug: slug, fulfillmentMethod: "delivery" as const, isGift: false, items: [{ variantId: variant, quantity: 2 }], recipientName: "Screen Buyer", recipientPhone: "+2348059990000", line1: "7 Ring Road", area: "Ring Road", landmark: "Near the roundabout", instructions: null, latitude: 7.3686, longitude: 3.8712, accuracyM: 20, note: null };
      const quote = await orders.quoteOrder(buyer, input, "req_screens");
      const { reference: orderRef } = await orders.placeOrder(buyer, quote.quoteId, input, "req_screens");
      const [intent] = await sql<{ ref: string; amount: bigint }[]>`
        select i.provider_reference as ref, i.amount_minor as amount from finance.payment_intents i join commerce.orders o on o.id = i.order_id where o.reference = ${orderRef}`;
      const paid = JSON.stringify({ event: "charge.success", data: { id: Date.now(), reference: intent!.ref, amount: Number(intent!.amount), currency: "NGN", fees: 2000, paid_at: new Date().toISOString() } });
      const logistics = await import("@/modules/logistics/server");
      await logistics.handlePaystackWebhook(paid, createHmac("sha512", secret).update(paid).digest("hex"), "req_screens");

      const { default: MyOrders } = await import("./orders/page");
      const myOrders = await render(MyOrders());
      expect(myOrders).toContain("Paid · waiting for the shop to accept");
      expect(myOrders).toContain("Home delivery · Delivery in progress");
      const { default: OrderPage } = await import("./orders/[reference]/page");
      const detail = await render(OrderPage({ params: Promise.resolve({ reference: orderRef }), searchParams: Promise.resolve({}) } as never));
      expect(detail).toContain("2 × Screen Test Amala");
      expect(detail).toContain("Screen Buyer");
      expect(detail).toContain("we&#x27;ll cancel it and refund you in full automatically");

      // Home address: asked for on the home page, then shown there and used for orders.
      const { default: AddressPage } = await import("./address/page");
      expect(await render(AddressPage({ searchParams: Promise.resolve({}) } as never))).toContain("Where should we deliver?");
      await orders.saveMyAddress(buyer, { line1: "7 Ring Road", area: "Ring Road", landmark: "Near the roundabout", latitude: 7.3686, longitude: 3.8712, accuracyM: null }, "req_screens");
      const withHome = await render(Shops({ searchParams: Promise.resolve({}) } as never));
      expect(withHome).toContain("Ring Road, Ibadan");
      const { default: Account } = await import("./account/page");
      const account = await render(Account({ searchParams: Promise.resolve({}) } as never));
      expect(account).toContain("Your details");
      expect(account).toContain("Change address");

      // Sending a package to someone.
      const { default: NewSend } = await import("./send/new/page");
      const sendForm = await render(NewSend());
      expect(sendForm).toContain("Pickup location");
      expect(sendForm).toContain("Drop-off location");
      expect(sendForm).toContain('name="pickupLatitude"');
      const sendInput = {
        senderName: "Screen Buyer", senderPhone: "+2348059990000", pickupLine1: "7 Ring Road", pickupArea: "Ring Road", pickupLandmark: "Near the roundabout",
        pickupLatitude: 7.3686, pickupLongitude: 3.8712, pickupAccuracyM: null, recipientName: "Screen Friend", recipientPhone: "+2348059991234",
        line1: "2 Bodija Estate", area: "Bodija", landmark: "Near the gate", instructions: null, latitude: 7.4352, longitude: 3.9133, accuracyM: null,
        sizeClass: "envelope" as const, packageDescription: "Birthday card",
      };
      const sendQuote = await logistics.quotePersonalDelivery(buyer, sendInput, "req_screens");
      const { reference: sendRef } = await logistics.createPersonalDelivery(buyer, sendQuote.quoteId, sendInput, "req_screens");
      const { default: Sends } = await import("./send/page");
      const sends = await render(Sends());
      expect(sends).toContain("To Screen Friend");
      expect(sends).toContain("Waiting for payment");
      const { default: SendDetail } = await import("./send/[reference]/page");
      const sendPage = await render(SendDetail({ params: Promise.resolve({ reference: sendRef }), searchParams: Promise.resolve({}) } as never));
      expect(sendPage).toContain("Birthday card");
      expect(sendPage).toContain("Pay now");

      await as(ownerId);
      const { default: ShopOrders } = await import("./business/[slug]/orders/page");
      const fresh = await render(ShopOrders({ params: Promise.resolve({ slug }) } as never));
      expect(fresh).toContain("New order");
      expect(fresh).not.toContain("Accept order");
      expect(fresh).toContain("Screen Buyer");
      expect(fresh).toContain("Branch staff handle this order");
      expect(fresh).toContain("Accept or reject by");
      await expect(orders.acceptOrder(who.actor!, orgId, orderRef, 20, "req_screens")).rejects.toThrow();

      await as(adminId);
      const { default: OpsOrders } = await import("./ops/orders/page");
      const opsOrders = await render(OpsOrders({ searchParams: Promise.resolve({ view: "open" }) } as never));
      expect(opsOrders).toContain(orderRef);
      expect(opsOrders).toContain("Waiting for the shop");
      expect(opsOrders).toContain("shop must accept by");
      const { default: OpsMoney } = await import("./ops/money/page");
      const report = await render(OpsMoney());
      expect(report).toContain("Owed to businesses now");
      expect(report).toContain("Held for orders on the way");
      const { default: BusinessPay } = await import("./ops/business-pay/page");
      expect(await render(BusinessPay())).toContain("Business pay");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("anyone can reach support; staff answer from the admin inbox", async () => {
    const support = await import("@/modules/support/server");
    await as(buyerId);
    const { default: Help } = await import("./help/page");
    const empty = await render(Help());
    expect(empty).toContain("Help and support");
    expect(empty).toContain("Send us a message");
    expect(empty).not.toContain("Call us"); // no contact details set yet
    const { reference } = await support.openTicket(buyerId, { topic: "order_issue", message: "Where is my amala?", reference: null }, "req_screens");

    const admin = await as(adminId);
    await support.saveSupportContact(admin, { phone: "08031110000", whatsapp: "08031110000", email: "help@example.com", hours: "Every day, 8am to 8pm" }, "req_screens");
    const { default: Inbox } = await import("./ops/support/page");
    const inbox = await render(Inbox({ searchParams: Promise.resolve({ view: "waiting" }) } as never));
    expect(inbox).toContain("Where is my amala?");
    expect(inbox).toContain("Needs a reply");
    const { default: OpsTicket } = await import("./ops/support/[reference]/page");
    const thread = await render(OpsTicket({ params: Promise.resolve({ reference }) } as never));
    expect(thread).toContain("Screen Buyer");
    expect(thread).toContain("Send reply");
    await support.replyAsAgent(admin, reference, "It's on the way now.", false, "req_screens");

    await as(buyerId);
    const withContact = await render(Help());
    expect(withContact).toContain("Call us");
    expect(withContact).toContain("https://wa.me/2348031110000");
    expect(withContact).toContain("New reply");
    const { default: Ticket } = await import("./help/[reference]/page");
    const convo = await render(Ticket({ params: Promise.resolve({ reference }), searchParams: Promise.resolve({}) } as never));
    expect(convo).toContain("It&#x27;s on the way now.");
    expect(convo).toContain("Dehlivar replied");
    const { default: Account } = await import("./account/page");
    const account = await render(Account({ searchParams: Promise.resolve({}) } as never));
    expect(account).toContain("Phone notifications");
    expect(account).toContain("Help and support");
    await support.saveSupportContact(admin, { phone: "", whatsapp: "", email: "", hours: "" }, "req_screens");
  });

  it("the admin sees everyone on the People page", async () => {
    await as(adminId);
    const { default: People } = await import("./ops/people/page");
    const all = await render(People({ searchParams: Promise.resolve({}) } as never));
    expect(all).toContain("Download spreadsheet");
    expect(all).toContain("Screen Buyer");
    const riders = await render(People({ searchParams: Promise.resolve({ role: "rider", q: "Screen" }) } as never));
    expect(riders).toContain("Screen Rider");
    expect(riders).not.toContain("Screen Buyer");
    expect(riders).toContain("/ops/people/export?q=Screen&amp;role=rider");
  });
});
