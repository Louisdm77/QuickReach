import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Integration test against a real PostgreSQL database built from the
 * migrations (run `npm run test:db` first, or let CI do it). Skipped when no
 * test database is configured.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("operations overview (database)", () => {
  let getOperationsOverview: typeof import("./overview").getOperationsOverview;
  let ibadanId: string;
  let lagosId: string;

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    ({ getOperationsOverview } = await import("./overview"));
    const { db } = await import("@/platform/db");
    const sql = db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    const cities = await sql<{ id: string; slug: string }[]>`select id, slug from geo.cities`;
    ibadanId = cities.find((c) => c.slug === "ibadan")?.id ?? "";
    lagosId = cities.find((c) => c.slug === "lagos")?.id ?? "";
  });

  const actor = (platformRoles: Actor["platformRoles"]): Actor => ({
    userId: "00000000-0000-4000-8000-0000000000e1",
    platformRoles,
    memberships: [],
    driverId: null,
    customerId: null,
    mfaVerifiedAt: new Date(),
  });

  it("gives unrestricted staff the whole network", async () => {
    const o = await getOperationsOverview(actor([{ role: "super_admin", cityIds: null }]));
    expect(o.scope).toBe("all");
    expect(o.cities.map((c) => c.name).sort()).toEqual(["Ibadan", "Lagos"]);
    // At least the two seeded ones (other test files may add more to the shared database).
    expect(o.businesses.active).toBeGreaterThanOrEqual(2);
    expect(o.riders.active).toBeGreaterThanOrEqual(2);
    // Other test files share this database, so compare with the database's own counts.
    const sql = (await import("@/platform/db")).db();
    const [expected] = await sql<{ unassigned: number; active: number }[]>`
      select count(*) filter (where status = 'searching_for_driver')::int as unassigned,
             count(*) filter (where status in ('assigned','at_pickup','picked_up','in_transit','failed','returning'))::int as active
      from logistics.deliveries where not is_demo`;
    const [openOrders] = await sql<{ n: number }[]>`
      select count(*)::int as n from commerce.orders where not is_demo and status in ('pending', 'confirmed', 'preparing', 'ready')`;
    expect(o.orders.open).toBe(openOrders!.n);
    expect(o.orders.open).toBeGreaterThanOrEqual(3); // the seeded ones
    expect(o.deliveries.unassigned).toBe(expected!.unassigned);
    expect(o.deliveries.active).toBe(expected!.active);
  });

  it("limits city staff to their own city", async () => {
    const ibadan = await getOperationsOverview(actor([{ role: "ops_agent", cityIds: [ibadanId] }]));
    expect(ibadan.cities.map((c) => c.name)).toEqual(["Ibadan"]);
    const sql = (await import("@/platform/db")).db();
    const [inIbadan] = await sql<{ n: number }[]>`
      select count(*)::int as n from logistics.deliveries where city_id = ${ibadanId} and status = 'searching_for_driver'`;
    expect(ibadan.deliveries.unassigned).toBe(inIbadan!.n);

    const lagos = await getOperationsOverview(actor([{ role: "ops_agent", cityIds: [lagosId] }]));
    expect(lagos.cities.map((c) => c.name)).toEqual(["Lagos"]);
    expect(lagos.deliveries.active + lagos.deliveries.unassigned).toBe(0);
    expect(lagos.businesses.active).toBe(0);
  });

  it("reports an unconfigured city as not ready", async () => {
    const o = await getOperationsOverview(actor([{ role: "super_admin", cityIds: null }]));
    // Lagos is never configured by any test.
    const lagos = o.cities.find((c) => c.name === "Lagos");
    expect(lagos).toMatchObject({ status: "planned", activeServiceAreas: 0, activePricingRuleSets: 0 });
  });

  it("refuses roles without reporting access", async () => {
    await expect(getOperationsOverview(actor([{ role: "support_agent", cityIds: null }]))).rejects.toThrow();
  });
});

describe.skipIf(!url)("actor loading (database)", () => {
  it("loads branch-scoped memberships and platform grants for a user", async () => {
    const { loadActorRows } = await import("@/modules/identity/actor-repository");
    const { buildActor } = await import("@/modules/identity");
    const staff = buildActor(await loadActorRows("00000000-0000-4000-8000-0000000000a2"), null);
    expect(staff.memberships).toEqual([
      { organizationId: "00000000-0000-4000-8000-000000000a00", role: "staff", branchIds: ["00000000-0000-4000-8000-000000000ab1"], grantedPermissions: [] },
    ]);
    const owner = buildActor(await loadActorRows("00000000-0000-4000-8000-0000000000a1"), null);
    expect(owner.memberships[0]?.branchIds).toBeNull();
    const ops = buildActor(await loadActorRows("00000000-0000-4000-8000-0000000000e1"), null);
    expect(ops.platformRoles).toHaveLength(1);
    expect(ops.platformRoles[0]?.role).toBe("ops_agent");
    const rider = buildActor(await loadActorRows("00000000-0000-4000-8000-0000000000d1"), null);
    expect(rider.driverId).toBe("00000000-0000-4000-8000-00000000dd01");
  });
});
