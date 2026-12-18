import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";
import { AppError } from "@/platform/errors";

/**
 * Business registration, rider applications and staff review, against a real
 * database built from the migrations. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

// Ibadan city centre, and a point about 5 km away (still in the city).
const IBADAN_POINT = { latitude: 7.4103, longitude: 3.9051 };
const LAGOS_POINT = { latitude: 6.5244, longitude: 3.3792 };

describe.skipIf(!url)("business and rider onboarding (database)", () => {
  let orgs: typeof import("@/modules/organizations/server");
  let fleet: typeof import("@/modules/fleet/server");
  let sql: import("@/platform/db").Sql;
  let ibadanId = "";
  let lagosId = "";
  // Fresh ids per run, so the suite can be re-run against the same database.
  const ownerId = crypto.randomUUID();
  const riderUserId = crypto.randomUUID();
  const otherUserId = crypto.randomUUID();
  const run = Math.random().toString(36).slice(2, 6).toUpperCase();
  const plate = `KSF-${run}`;

  const staff = (role: Actor["platformRoles"][number]["role"], cityIds: string[] | null): Actor => ({
    userId: "00000000-0000-4000-8000-0000000000e1",
    platformRoles: [{ role, cityIds }],
    memberships: [],
    driverId: null,
    customerId: null,
    mfaVerifiedAt: new Date(),
  });

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    orgs = await import("@/modules/organizations/server");
    fleet = await import("@/modules/fleet/server");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    await sql`
      insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
        (${ownerId}, ${`owner-${run}@example.com`}, now(), '{"display_name":"Bisi Owner"}'),
        (${riderUserId}, ${`rider-${run}@example.com`}, now(), '{"display_name":"Kunle Rider"}'),
        (${otherUserId}, ${`other-${run}@example.com`}, now(), '{"display_name":"Someone Else"}')
`;
    const cities = await sql<{ id: string; slug: string }[]>`select id, slug from geo.cities`;
    ibadanId = cities.find((c) => c.slug === "ibadan")?.id ?? "";
    lagosId = cities.find((c) => c.slug === "lagos")?.id ?? "";
  });

  const businessInput = () => ({
    businessName: "Iya Bisi Kitchen",
    vendorType: "restaurant",
    sellsOnMarketplace: true,
    usesLogistics: true,
    branchName: "Bodija",
    cityId: ibadanId,
    line1: "14 Bodija Market Road",
    area: "Bodija",
    landmark: "Opposite the market gate",
    phone: "+2348031112222",
    ...IBADAN_POINT,
    accuracyM: 12,
  });

  let slug = "";
  let orgId = "";

  it("registers a business with its owner and first branch, awaiting review", async () => {
    ({ slug } = await orgs.registerBusiness(ownerId, businessInput(), "req_test_register"));
    const [row] = await sql<{ id: string; status: string; role: string; branches: number }[]>`
      select o.id, o.status, m.role_code as role,
             (select count(*)::int from org.vendor_branches b where b.organization_id = o.id) as branches
      from org.organizations o join org.organization_members m on m.organization_id = o.id
      where o.slug = ${slug}`;
    expect(row).toMatchObject({ status: "pending_verification", role: "owner", branches: 1 });
    orgId = row!.id;
    const audit = await sql`select 1 from platform.audit_log where resource_id = ${orgId} and action = 'organization.registered'`;
    expect(audit).toHaveLength(1);
  });

  it("rejects a branch pin outside the chosen city", async () => {
    await expect(orgs.registerBusiness(ownerId, { ...businessInput(), businessName: "Wrong Place", ...LAGOS_POINT }, "req")).rejects.toThrow(/not in the city/);
  });

  it("gives the same not-found answer to someone who is not a member", async () => {
    const outsider: Actor = { userId: otherUserId, platformRoles: [], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: null };
    await expect(orgs.getBusinessOverview(outsider, slug)).rejects.toThrow(/couldn't find/);
    await expect(orgs.getBusinessOverview(outsider, "does-not-exist")).rejects.toThrow(/couldn't find/);
  });

  it("lets only permitted staff review, and only once", async () => {
    await expect(orgs.listBusinessApplications(staff("support_agent", null), "pending_verification")).rejects.toThrow(AppError);
    const lagosManager = staff("ops_manager", [lagosId]);
    expect((await orgs.listBusinessApplications(lagosManager, "pending_verification")).map((a) => a.slug)).not.toContain(slug);
    await expect(orgs.reviewBusiness(lagosManager, orgId, { decision: "approve", note: null }, "req")).rejects.toThrow(AppError);

    const manager = staff("ops_manager", [ibadanId]);
    const queue = await orgs.listBusinessApplications(manager, "pending_verification");
    expect(queue.find((a) => a.slug === slug)?.branches[0]?.landmark).toBe("Opposite the market gate");

    await orgs.reviewBusiness(manager, orgId, { decision: "approve", note: "Visited the shop" }, "req_test_approve");
    await expect(orgs.reviewBusiness(manager, orgId, { decision: "reject", note: "changed my mind" }, "req")).rejects.toThrow(/already been reviewed/);

    const [after] = await sql<{ status: string; vendor_status: string }[]>`
      select o.status, v.status as vendor_status from org.organizations o join org.vendors v on v.organization_id = o.id where o.id = ${orgId}`;
    expect(after).toEqual({ status: "active", vendor_status: "active" });
  });

  it("lets a rider apply once, and re-apply only after a rejection", async () => {
    const input = { phone: "+2348035556666", cityId: ibadanId, vehicleType: "motorcycle" as const, plateNumber: plate, make: "Bajaj", model: "Boxer", color: "Red" };
    await fleet.applyAsRider(riderUserId, input, "req_test_rider");
    await expect(fleet.applyAsRider(riderUserId, input, "req")).rejects.toThrow(/already being reviewed/);
    await expect(fleet.applyAsRider(otherUserId, { ...input, phone: "+2348035557777" }, "req")).rejects.toThrow(/already registered to another rider/);
    await expect(fleet.applyAsRider(otherUserId, { ...input, vehicleType: "car", plateNumber: `LND-${run}` }, "req")).rejects.toThrow(/not taking riders with that vehicle/);

    const profile = await fleet.getMyRiderProfile(riderUserId);
    expect(profile).toMatchObject({ status: "pending_verification", vehicle: { type: "motorcycle", plateNumber: plate } });

    const manager = staff("ops_manager", null);
    const [app] = (await fleet.listRiderApplications(manager, "pending_verification")).filter((a) => a.id === profile!.id);
    await expect(fleet.reviewRider(manager, app!.id, { decision: "approve", note: null, checkedInPerson: false }, "req")).rejects.toThrow(/checks/);
    await fleet.reviewRider(manager, app!.id, { decision: "reject", note: "Plate photo unreadable", checkedInPerson: false }, "req");
    expect((await fleet.getMyRiderProfile(riderUserId))?.status).toBe("rejected");

    await fleet.applyAsRider(riderUserId, input, "req_test_reapply");
    await sql`update fleet.drivers set profile_photo_path = ${app!.id + "/profile-fixture.jpg"} where id = ${app!.id}`;
    await fleet.reviewRider(manager, app!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    const approved = await fleet.getMyRiderProfile(riderUserId);
    expect(approved?.status).toBe("active");
    const [avail] = await sql`select state from fleet.driver_availability where driver_id = ${app!.id}`;
    expect(avail?.state).toBe("offline");
  });
  it("pauses and resumes a business, only by permitted staff, with a reason", async () => {
    const lagosManager = staff("ops_manager", [lagosId]);
    const manager = staff("ops_manager", [ibadanId]);
    await expect(orgs.setBusinessPaused(lagosManager, orgId, true, "Complaints under review", "req")).rejects.toThrow(AppError);
    await expect(orgs.setBusinessPaused(staff("support_agent", null), orgId, true, "Complaints under review", "req")).rejects.toThrow(AppError);
    await expect(orgs.setBusinessPaused(manager, orgId, true, "", "req")).rejects.toThrow(/reason/);
    await expect(orgs.setBusinessPaused(manager, orgId, false, "Not paused yet", "req")).rejects.toThrow(/isn't paused/);
    await orgs.setBusinessPaused(manager, orgId, true, "Complaints under review", "req");
    expect((await sql<{ status: string }[]>`select status from org.organizations where id = ${orgId}`)[0]?.status).toBe("suspended");
    expect((await orgs.listBusinessApplications(manager, "paused", "iya bisi")).map((a) => a.id)).toContain(orgId);
    expect((await orgs.listBusinessApplications(manager, "reviewed")).map((a) => a.id)).not.toContain(orgId);
    await expect(orgs.setBusinessPaused(manager, orgId, true, "Again", "req")).rejects.toThrow(/already paused/);
    await orgs.setBusinessPaused(manager, orgId, false, "Complaints resolved", "req");
    expect((await sql<{ status: string }[]>`select status from org.organizations where id = ${orgId}`)[0]?.status).toBe("active");
    const audits = await sql<{ action: string; reason: string }[]>`
      select action, reason from platform.audit_log where resource_id = ${orgId} and action in ('organization.paused', 'organization.resumed') order by occurred_at`;
    expect(audits).toEqual([{ action: "organization.paused", reason: "Complaints under review" }, { action: "organization.resumed", reason: "Complaints resolved" }]);
    const [personal] = await sql<{ id: string }[]>`select id from org.organizations where slug = 'personal-sends'`;
    if (personal) await expect(orgs.setBusinessPaused(staff("super_admin", null), personal.id, true, "Should not work", "req")).rejects.toThrow(/can't be paused/);
  });

  it("pauses a rider (offline, no jobs) and resumes them; never during a delivery", async () => {
    const profile = await fleet.getMyRiderProfile(riderUserId);
    const driverId = profile!.id;
    const manager = staff("ops_manager", [ibadanId]);
    await sql`update fleet.driver_availability set state = 'online' where driver_id = ${driverId}`;
    await expect(fleet.setRiderPaused(staff("ops_manager", [lagosId]), driverId, true, "Complaints under review", "req")).rejects.toThrow(AppError);
    await expect(fleet.setRiderPaused(staff("ops_agent", null), driverId, true, "Complaints under review", "req")).rejects.toThrow(AppError);
    await expect(fleet.setRiderPaused({ ...manager, mfaVerifiedAt: null }, driverId, true, "Complaints under review", "req")).rejects.toThrow(/authenticator/);
    // On a delivery: refused.
    const [busy] = await sql<{ id: string; reference: string }[]>`
      select id, reference from logistics.deliveries where status = 'assigned' limit 1`;
    if (busy) {
      const [before] = await sql<{ driver: string | null }[]>`select assigned_driver_id as driver from logistics.deliveries where id = ${busy.id}`;
      await sql`update logistics.deliveries set assigned_driver_id = ${driverId} where id = ${busy.id}`;
      await expect(fleet.setRiderPaused(manager, driverId, true, "Complaints under review", "req")).rejects.toThrow(/on delivery/);
      await sql`update logistics.deliveries set assigned_driver_id = ${before!.driver} where id = ${busy.id}`;
    }
    await fleet.setRiderPaused(manager, driverId, true, "Complaints under review", "req");
    const [after] = await sql<{ status: string; state: string }[]>`
      select d.status, a.state from fleet.drivers d join fleet.driver_availability a on a.driver_id = d.id where d.id = ${driverId}`;
    expect(after).toEqual({ status: "suspended", state: "offline" });
    expect((await fleet.listRiderApplications(manager, "paused", "kunle")).map((r) => r.id)).toContain(driverId);
    expect((await fleet.listRiderApplications(manager, "paused", plate.toLowerCase())).map((r) => r.id)).toContain(driverId);
    await fleet.setRiderPaused(manager, driverId, false, "Complaints resolved", "req");
    expect((await fleet.getMyRiderProfile(riderUserId))?.status).toBe("active");
    const [audit] = await sql<{ reason: string }[]>`select reason from platform.audit_log where resource_id = ${driverId} and action = 'rider.paused'`;
    expect(audit?.reason).toBe("Complaints under review");
  });
});
