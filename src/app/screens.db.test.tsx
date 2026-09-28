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
});
