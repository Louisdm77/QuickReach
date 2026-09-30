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
const OYO_TOWN_EDGE = { latitude: 7.6700, longitude: 3.9400 }; // ~32 km north: in the city, outside a 25 km area

describe.skipIf(!url)("delivery requests (database)", () => {
  let geo: typeof import("@/modules/geo/server");
  let pricing: typeof import("@/modules/pricing/server");
  let logistics: typeof import("@/modules/logistics/server");
  let orgs: typeof import("@/modules/organizations/server");
  let sql: import("@/platform/db").Sql;
  const dropoffCodeOf = async (ref: string) =>
    (await sql<{ c: string }[]>`select k.dropoff_code as c from logistics.delivery_codes k join logistics.deliveries d on d.id = k.delivery_id where d.reference = ${ref}`)[0]!.c;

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
    // Jobs left waiting by earlier runs would crowd the riders' job list.
    await sql`update logistics.deliveries set status = 'cancelled' where status = 'searching_for_driver'`;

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

  it("refuses requests until the city is open", async () => {
    await sql`update geo.cities set status = 'planned' where id = ${ibadanId}`;
    await expect(logistics.quoteDelivery(owner, orgId, request(), "req")).rejects.toThrow(/not opened/);
    await orgs.reviewBusiness(admin, orgId, { decision: "approve", note: null }, "req");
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
    await expect(logistics.quoteDelivery(owner, orgId, request(OYO_TOWN), "req")).rejects.toThrow(/customer's pin is outside the delivery area \(it is \d+\.\d km from the centre of Ibadan/);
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
    expect(JSON.stringify(detail)).not.toContain("dropoff"+"Code"); // the business never sees the receiver's code
    expect(await dropoffCodeOf(a.reference)).toMatch(/^\d{4}$/);
    expect(detail.pickupCode).not.toBe(await dropoffCodeOf(a.reference));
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

  // ------------------------------------------------------------ rider jobs
  const makeRider = async (approve = true): Promise<Actor> => {
    const userId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${userId}, ${`rider-${userId.slice(0, 8)}@example.com`}, now())`;
    const fleet = await import("@/modules/fleet/server");
    const phone = `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    await fleet.applyAsRider(userId, { phone, cityId: ibadanId, vehicleType: "motorcycle", plateNumber: `RJ${userId.slice(0, 6).toUpperCase()}`, make: null, model: null, color: "Red" }, "req");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${userId}`;
    if (approve) await fleet.reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    return { userId, platformRoles: [], memberships: [], driverId: driver!.id, customerId: null, mfaVerifiedAt: null };
  };
  const newDelivery = async () => {
    const q = await logistics.quoteDelivery(owner, orgId, request(), "req");
    return (await logistics.createDeliveryRequest(owner, orgId, q.quoteId, request(), "req")).reference;
  };

  it("only approved, online riders see and take jobs", async () => {
    const pending = await makeRider(false);
    await expect(logistics.setRiderOnline(pending, true, "req")).rejects.toThrow(/approved/);
    const rider = await makeRider();
    const reference = await newDelivery();
    expect((await logistics.getRiderDashboard(rider)).openJobs).toHaveLength(0);
    await expect(logistics.acceptJob(rider, reference, "req")).rejects.toThrow(/Go online/);
    await logistics.setRiderOnline(rider, true, "req");
    const board = await logistics.getRiderDashboard(rider);
    const job = board.openJobs.find((j) => j.reference === reference);
    expect(job?.dropoffArea).toBe("Dugbe");
    // Before accepting, the recipient's street and phone are not shown.
    expect(JSON.stringify(board.openJobs)).not.toContain("5 Dugbe Market Road");
    expect(JSON.stringify(board.openJobs)).not.toContain("8059998888");
  });

  it("gives a job to exactly one rider, runs it with codes, and records proof", async () => {
    await sql`update fleet.driver_availability set state = 'offline'`; // riders left online by earlier tests
    const a = await makeRider();
    const b = await makeRider();
    await logistics.setRiderOnline(a, true, "req");
    await logistics.setRiderOnline(b, true, "req");
    const reference = await newDelivery();

    const results = await Promise.allSettled([logistics.acceptJob(a, reference, "req"), logistics.acceptJob(b, reference, "req")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const winner = results[0]!.status === "fulfilled" ? a : b;
    const loser = winner === a ? b : a;
    await expect(logistics.acceptJob(loser, reference, "req")).rejects.toThrow(/already taken/);
    await logistics.acceptJob(winner, reference, "req"); // pressing again is harmless

    const other = await newDelivery();
    await expect(logistics.acceptJob(winner, other, "req")).rejects.toThrow(/current job/);
    await expect(logistics.setRiderOnline(winner, false, "req")).rejects.toThrow(/before going offline/);

    const detail = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(detail.status).toBe("assigned");
    expect(detail.rider?.vehicle).toContain("Red");
    const active = (await logistics.getRiderDashboard(winner)).activeJob!;
    expect(active.dropoff.line1).toBe("5 Dugbe Market Road");

    await expect(logistics.confirmDropoff(winner, reference, await dropoffCodeOf(reference), "req")).rejects.toThrow(/pickup code first/);
    await expect(logistics.confirmPickup(loser, reference, detail.pickupCode!, "req")).rejects.toThrow();
    const wrong = detail.pickupCode === "0000" ? "1111" : "0000";
    await expect(logistics.confirmPickup(winner, reference, wrong, "req")).rejects.toThrow(/4 tries left/);
    await logistics.arriveAtPickup(winner, reference, "req");
    await logistics.confirmPickup(winner, reference, detail.pickupCode!, "req");
    await expect(logistics.cancelDelivery(owner, orgId, reference, "req")).rejects.toThrow(/already collected/);
    await logistics.confirmDropoff(winner, reference, await dropoffCodeOf(reference), "req");
    await logistics.confirmDropoff(winner, reference, await dropoffCodeOf(reference), "req"); // replay is harmless

    const done = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(done.status).toBe("delivered");
    expect(done.history.map((h) => h.status)).toEqual(["pending", "searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit", "delivered"]);
    expect(done.pickupCode).toBeNull();
    const [proof] = await sql`select method, otp_verified from logistics.proof_of_delivery p join logistics.deliveries d on d.id = p.delivery_id where d.reference = ${reference}`;
    expect(proof).toMatchObject({ method: "otp", otp_verified: true });
    expect((await logistics.getRiderDashboard(winner)).completedToday).toBeGreaterThanOrEqual(1);
    await logistics.setRiderOnline(winner, false, "req");
  });

  it("locks a job after too many wrong codes", async () => {
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const reference = await newDelivery();
    await logistics.acceptJob(rider, reference, "req");
    const { pickupCode } = await logistics.getOrganizationDelivery(owner, orgId, reference);
    const wrong = pickupCode === "0000" ? "1111" : "0000";
    for (let i = 0; i < 4; i++) await expect(logistics.confirmPickup(rider, reference, wrong, "req")).rejects.toThrow(/(try|tries) left/);
    await expect(logistics.confirmPickup(rider, reference, wrong, "req")).rejects.toThrow(/locked/);
    await expect(logistics.confirmPickup(rider, reference, pickupCode!, "req")).rejects.toThrow(/locked/);
  });

  it("lets a rider hand a job back before pickup, and a business cancel", async () => {
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const reference = await newDelivery();
    await logistics.acceptJob(rider, reference, "req");
    await logistics.releaseJob(rider, reference, "vehicle_problem", "req");
    const back = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(back.status).toBe("searching_for_driver");
    expect(back.rider).toBeNull();
    expect(back.handedBack).toBe(true);
    // Straight back to other riders (and free online riders get a text); the rider who handed it back
    // doesn't see it for a while, then does again if nobody took it.
    const next = await makeRider();
    await logistics.setRiderOnline(next, true, "req");
    expect((await logistics.getRiderDashboard(next)).openJobs.some((j) => j.reference === reference)).toBe(true);
    expect((await logistics.getRiderDashboard(rider)).openJobs.some((j) => j.reference === reference)).toBe(false);
    const [texts] = await sql<{ n: number }[]>`
      select count(*)::int as n from engagement.notifications n
      join platform.outbox_events e on e.id = n.source_event_id
      where n.template_code = 'rider.new_job' and e.aggregate_id = ${back.id} and e.event_type = 'delivery.unassigned' and n.recipient_user_id = ${rider.userId}`;
    expect(texts?.n).toBe(0); // not the rider who handed it back
    await sql`update logistics.delivery_assignments set ended_at = now() - interval '20 minutes'
              where driver_id = ${rider.driverId} and status = 'released'`;
    expect((await logistics.getRiderDashboard(rider)).openJobs.some((j) => j.reference === reference)).toBe(true);
    await logistics.acceptJob(next, reference, "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).handedBack).toBe(false);

    const stranger: Actor = { ...owner, userId: crypto.randomUUID(), memberships: [] };
    await expect(logistics.cancelDelivery(stranger, orgId, reference, "req")).rejects.toThrow();
    await logistics.cancelDelivery(owner, orgId, reference, "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).status).toBe("cancelled");
    expect((await logistics.getRiderDashboard(next)).activeJob).toBeNull();
    const [assignment] = await sql<{ status: string }[]>`
      select a.status from logistics.delivery_assignments a join logistics.deliveries d on d.id = a.delivery_id
      where d.reference = ${reference} and a.driver_id = ${next.driverId}`;
    expect(assignment?.status).toBe("cancelled");
  });

  it("lets the owner move a branch pin, and explains a branch outside the area", async () => {
    const LAGOS = { latitude: 6.5244, longitude: 3.3792, accuracyM: null };
    await expect(orgs.updateBranchLocation(owner, orgId, branchId, LAGOS, "req")).rejects.toThrow(/not in this branch's city/);
    // Inside Ibadan but outside a 25 km area: allowed as a pin, refused for deliveries with a clear reason.
    await orgs.updateBranchLocation(owner, orgId, branchId, { ...OYO_TOWN_EDGE, accuracyM: null }, "req");
    await expect(logistics.quoteDelivery(owner, orgId, request(), "req")).rejects.toThrow(/pin for your branch "Bodija" is outside the delivery area/);
    await orgs.updateBranchLocation(owner, orgId, branchId, { ...BODIJA, accuracyM: 10 }, "req");
    await logistics.quoteDelivery(owner, orgId, request(), "req");
    const stranger: Actor = { ...owner, userId: crypto.randomUUID(), memberships: [] };
    await expect(orgs.updateBranchLocation(stranger, orgId, branchId, { ...BODIJA, accuracyM: null }, "req")).rejects.toThrow();
  });

  it("lets an admin unlock codes, remove a rider, and cancel, with a reason", async () => {
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const reference = await newDelivery();
    await logistics.acceptJob(rider, reference, "req");
    const { pickupCode } = await logistics.getOrganizationDelivery(owner, orgId, reference);
    const wrong = pickupCode === "0000" ? "1111" : "0000";
    for (let i = 0; i < 5; i++) await expect(logistics.confirmPickup(rider, reference, wrong, "req")).rejects.toThrow();
    const open = await logistics.listDeliveriesForOps(admin, "open");
    expect(open.find((d) => d.reference === reference)?.needsAttention).toBe("Locked after wrong codes");

    await expect(logistics.opsUnlockCodes(admin, reference, "", "req")).rejects.toThrow(/reason/);
    await logistics.opsUnlockCodes(admin, reference, "called business and customer", "req");
    await expect(logistics.confirmPickup(rider, reference, wrong, "req")).rejects.toThrow(/4 tries left/);

    await logistics.opsReleaseRider(admin, reference, "rider not answering", "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).status).toBe("searching_for_driver");
    await logistics.opsCancelDelivery(admin, reference, "business asked by phone", "req");
    const done = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(done.status).toBe("cancelled");
    const [audit] = await sql<{ reason: string }[]>`
      select reason from platform.audit_log where action = 'delivery.cancelled_by_admin' order by occurred_at desc limit 1`;
    expect(audit?.reason).toBe("business asked by phone");

    const notAdmin: Actor = { ...owner };
    await expect(logistics.listDeliveriesForOps(notAdmin, "open")).rejects.toThrow();
    await expect(logistics.opsCancelDelivery(notAdmin, await newDelivery(), "trying", "req")).rejects.toThrow();
  });

  it("keeps one role per account", async () => {
    const rider = await makeRider(false);
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    await expect(
      orgs.registerBusiness(rider.userId, { businessName: "Rider Shop", vendorType: "restaurant", sellsOnMarketplace: false, usesLogistics: true, branchName: "Main", cityId: city!.id, line1: "1 Road", area: null, landmark: "Near the gate", phone: "+2348031230099", ...BODIJA, accuracyM: null }, "req"),
    ).rejects.toThrow(/This is a rider account/);
    const fleet = await import("@/modules/fleet/server");
    await expect(
      fleet.applyAsRider(owner.userId, { phone: "+2348031230098", cityId: city!.id, vehicleType: "motorcycle", plateNumber: "OWN-123", make: null, model: null, color: null }, "req"),
    ).rejects.toThrow(/This is a business account/);
  });

  it("lets new businesses start at once, 5 a day until verified; blocked ones can't", async () => {
    const newOwnerId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${newOwnerId}, ${`new-${newOwnerId.slice(0, 8)}@example.com`}, now())`;
    const { slug } = await orgs.registerBusiness(
      newOwnerId,
      { businessName: "Brand New Shop", vendorType: "social_seller", sellsOnMarketplace: false, usesLogistics: true, branchName: "Main", cityId: ibadanId, line1: "9 Bodija Road", area: "Bodija", landmark: "Near the church", phone: "+2348031239999", ...BODIJA, accuracyM: 15 },
      "req",
    );
    const [org] = await sql<{ id: string; branch: string }[]>`
      select o.id, (select id from org.vendor_branches b where b.organization_id = o.id limit 1) as branch from org.organizations o where o.slug = ${slug}`;
    const newOwner: Actor = { userId: newOwnerId, platformRoles: [], memberships: [{ organizationId: org!.id, role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };
    const req = () => request({ branchId: org!.branch });
    for (let i = 0; i < 5; i++) {
      const q = await logistics.quoteDelivery(newOwner, org!.id, req(), "req");
      await logistics.createDeliveryRequest(newOwner, org!.id, q.quoteId, req(), "req");
    }
    await expect(logistics.quoteDelivery(newOwner, org!.id, req(), "req")).rejects.toThrow(/5 deliveries a day/);
    await orgs.reviewBusiness(admin, org!.id, { decision: "approve", note: null }, "req");
    await logistics.quoteDelivery(newOwner, org!.id, req(), "req"); // verified: no limit

    const blockedId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${blockedId}, ${`blk-${blockedId.slice(0, 8)}@example.com`}, now())`;
    const b = await orgs.registerBusiness(
      blockedId,
      { businessName: "Blocked Shop", vendorType: "social_seller", sellsOnMarketplace: false, usesLogistics: true, branchName: "Main", cityId: ibadanId, line1: "1 Road", area: null, landmark: "Near the gate", phone: "+2348031238888", ...BODIJA, accuracyM: null },
      "req",
    );
    const [borg] = await sql<{ id: string; branch: string }[]>`
      select o.id, (select id from org.vendor_branches x where x.organization_id = o.id limit 1) as branch from org.organizations o where o.slug = ${b.slug}`;
    await orgs.reviewBusiness(admin, borg!.id, { decision: "reject", note: "Fake details" }, "req");
    const blocked: Actor = { ...newOwner, userId: blockedId, memberships: [{ organizationId: borg!.id, role: "owner", branchIds: null }] };
    await expect(logistics.quoteDelivery(blocked, borg!.id, request({ branchId: borg!.branch }), "req")).rejects.toThrow(/can't request deliveries/);
  });

  it("pays riders their share: fixed at booking, added on completion, paid out by an admin", async () => {
    const payments = await import("@/modules/payments/server");
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");

    // "Not for me" hides a job from this rider only.
    const skipped = await newDelivery();
    await logistics.declineJob(rider, skipped, "req");
    expect((await logistics.getRiderDashboard(rider)).openJobs.some((j) => j.reference === skipped)).toBe(false);
    const other = await makeRider();
    await logistics.setRiderOnline(other, true, "req");
    expect((await logistics.getRiderDashboard(other)).openJobs.some((j) => j.reference === skipped)).toBe(true);
    await logistics.opsCancelDelivery(admin, skipped, "test clean-up", "req");

    const reference = await newDelivery();
    const [row] = await sql<{ fee: bigint; pay: bigint }[]>`select fee_minor as fee, rider_pay_minor as pay from logistics.deliveries where reference = ${reference}`;
    expect(row!.pay).toBe((row!.fee * 8000n + 5000n) / 10000n); // 80%, rounded to the kobo
    const job = (await logistics.getRiderDashboard(rider)).openJobs.find((j) => j.reference === reference);
    expect(job?.pay.amount_minor).toBe(row!.pay.toString());

    await logistics.acceptJob(rider, reference, "req");
    const codes = await logistics.getOrganizationDelivery(owner, orgId, reference);
    await logistics.confirmPickup(rider, reference, codes.pickupCode!, "req");
    const { pay } = await logistics.confirmDropoff(rider, reference, await dropoffCodeOf(reference), "req");
    expect(pay?.amount_minor).toBe(row!.pay.toString());
    await logistics.confirmDropoff(rider, reference, await dropoffCodeOf(reference), "req"); // replay: paid once only

    const earnings = await payments.getRiderEarnings(rider);
    expect(earnings.owed.amount_minor).toBe(row!.pay.toString());
    expect(earnings.today.amount_minor).toBe(row!.pay.toString());
    expect(earnings.completed[0]?.reference).toBe(reference);

    const balances = await payments.listRiderBalances(admin);
    expect(balances.find((b) => b.driverId === rider.driverId)?.owed.amount_minor).toBe(row!.pay.toString());
    await expect(payments.recordManualRiderPayout(admin, rider.driverId!, row!.pay + 1n, "GTB transfer", "req")).rejects.toThrow(/more than QuickReach owes/);
    const stale = { ...admin, mfaVerifiedAt: new Date(Date.now() - 60 * 60 * 1000) };
    await expect(payments.recordManualRiderPayout(stale, rider.driverId!, row!.pay, "GTB transfer", "req")).rejects.toThrow(/authenticator code again/);
    await payments.recordManualRiderPayout(admin, rider.driverId!, row!.pay, "GTB transfer 28 Sept", "req");
    const after = await payments.getRiderEarnings(rider);
    expect(after.owed.amount_minor).toBe("0");
    expect(after.payouts[0]?.amount.amount_minor).toBe(row!.pay.toString());
    await expect(payments.getRiderEarnings(owner)).rejects.toThrow();

    // Every journal balances (the database would refuse otherwise), and the rider's account nets to zero.
    const [ledger] = await sql<{ n: number }[]>`
      select count(*)::int as n from finance.ledger_journals where reference_id in (
        select id from logistics.deliveries where reference = ${reference}) and kind = 'rider_earning'`;
    expect(ledger?.n).toBe(1);
  });

  it("uses the rider share saved with the prices for new deliveries", async () => {
    await pricing.savePriceSettings(admin, ibadanId, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: 600_000n, expressSurchargeMinor: 70_000n, largeSurchargeMinor: 40_000n, bulkySurchargeMinor: null }, "req", 7500);
    expect((await pricing.getCityPricing(admin, ibadanId))?.riderShareBps).toBe(7500);
    const reference = await newDelivery();
    const [row] = await sql<{ fee: bigint; pay: bigint }[]>`select fee_minor as fee, rider_pay_minor as pay from logistics.deliveries where reference = ${reference}`;
    expect(row!.pay).toBe((row!.fee * 7500n + 5000n) / 10000n);
    await pricing.savePriceSettings(admin, ibadanId, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: 600_000n, expressSurchargeMinor: 70_000n, largeSurchargeMinor: 40_000n, bulkySurchargeMinor: null }, "req");
  });

  it("tracks the rider for the customer only while the job is active", async () => {
    const rider = await makeRider();
    const at = (lat: number, secondsAgo = 0) => ({ latitude: lat, longitude: 3.92, accuracyM: 15, headingDeg: 90, speedKmh: 25, recordedAt: new Date(Date.now() - secondsAgo * 1000) });
    // Offline riders' positions are not stored.
    expect((await logistics.reportRiderPosition(rider, at(7.43))).stored).toBe(false);
    await logistics.setRiderOnline(rider, true, "req");
    expect((await logistics.reportRiderPosition(rider, at(7.43))).stored).toBe(true);
    expect((await logistics.reportRiderPosition(rider, at(7.431))).stored).toBe(false); // too soon after the last one
    expect((await logistics.reportRiderPosition(rider, at(7.44, 600))).stored).toBe(false); // too old
    await expect(logistics.reportRiderPosition(owner, at(7.43))).rejects.toThrow();

    const reference = await newDelivery();
    const detail = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(detail.trackingToken).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await logistics.getTrackingView("not-a-real-token-xxxxxx")).toBeNull();

    const waiting = await logistics.getTrackingView(detail.trackingToken);
    expect(waiting?.status).toBe("searching_for_driver");
    expect(waiting?.rider).toBeNull();
    expect(waiting?.riderPosition).toBeNull();

    await logistics.acceptJob(rider, reference, "req");
    const onJob = await logistics.getTrackingView(detail.trackingToken);
    expect(onJob?.rider?.firstName).toBeTruthy();
    expect(onJob?.riderPosition?.latitude).toBeCloseTo(7.43, 3);
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).riderPosition).not.toBeNull();
    // Nothing private on the public page: no phone numbers, pickup code or street address.
    // The receiver does see their own delivery code, so they don't need a text or WhatsApp for it.
    const json = JSON.stringify(onJob);
    expect(json).not.toContain("8059998888");
    expect(json).not.toContain(`"${detail.pickupCode}"`);
    expect(onJob?.deliveryCode).toBe(await dropoffCodeOf(reference));
    expect(json).not.toContain("5 Dugbe Market Road");

    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    await logistics.confirmDropoff(rider, reference, await dropoffCodeOf(reference), "req");
    const done = await logistics.getTrackingView(detail.trackingToken);
    expect(done?.status).toBe("delivered");
    expect(done?.deliveryCode).toBeNull();
    expect(done?.riderPosition).toBeNull();
    expect(done?.rider).toBeNull();
  });

  it("keeps a rider history and adds up the money per day", async () => {
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const kept = await newDelivery();
    await logistics.acceptJob(rider, kept, "req");
    const c = await logistics.getOrganizationDelivery(owner, orgId, kept);
    await logistics.confirmPickup(rider, kept, c.pickupCode!, "req");
    await logistics.confirmDropoff(rider, kept, await dropoffCodeOf(kept), "req");
    const handedBack = await newDelivery();
    await logistics.acceptJob(rider, handedBack, "req");
    await logistics.releaseJob(rider, handedBack, "vehicle_problem", "req");
    const skipped = await newDelivery();
    await logistics.declineJob(rider, skipped, "req");

    const history = await logistics.getRiderHistory(rider);
    expect(history.map((h) => [h.reference, h.outcome])).toEqual([
      [handedBack, "handed_back"],
      [kept, "delivered"],
    ]);
    expect(history[0]?.releaseReason).toBe("Problem with my motorcycle");
    expect(history[1]?.pay).not.toBeNull();

    const payments = await import("@/modules/payments/server");
    const report = await payments.getMoneyReport(admin);
    const today = report.days[0]!;
    expect(today.delivered).toBeGreaterThanOrEqual(1);
    expect(today.kept).toBe(today.fees - today.riderPay);
    expect(report.totals.today.kept).toBe(today.kept);
    expect(report.days).toHaveLength(31);
    await expect(payments.getMoneyReport(owner)).rejects.toThrow();
    await expect(logistics.getRiderHistory(owner)).rejects.toThrow();
  });

  it("brings a package back when the receiver can't be reached, and pays the rider", async () => {
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const reference = await newDelivery();
    await logistics.acceptJob(rider, reference, "req");
    const detail = await logistics.getOrganizationDelivery(owner, orgId, reference);
    await expect(logistics.reportMissedDropoff(rider, reference, { reason: "recipient_unreachable", calls: 2, note: null }, "req")).rejects.toThrow(/once you have the package/);
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");

    // Must call first; "other" needs a note.
    await expect(logistics.reportMissedDropoff(rider, reference, { reason: "recipient_unreachable", calls: 1, note: null }, "req")).rejects.toThrow(/at least twice/);
    await expect(logistics.reportMissedDropoff(rider, reference, { reason: "other", calls: 3, note: null }, "req")).rejects.toThrow(/Say briefly/);
    await logistics.reportMissedDropoff(rider, reference, { reason: "recipient_unreachable", calls: 3, note: "Gate locked" }, "req");
    await logistics.reportMissedDropoff(rider, reference, { reason: "recipient_unreachable", calls: 3, note: null }, "req"); // pressed twice

    const job = (await logistics.getRiderDashboard(rider)).activeJob;
    expect(job?.status).toBe("failed");
    expect(job?.missed?.reason).toBe("The receiver isn't answering calls");
    expect(job?.missed?.minutesLeft).toBeGreaterThan(0);
    const waiting = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(waiting.missed?.reason).toBe("The receiver isn't answering calls");
    expect(waiting.pickupCode).toBe(detail.pickupCode); // needed to take it back
    const [text] = await sql<{ n: number }[]>`
      select count(*)::int as n from engagement.notifications n join logistics.deliveries d on d.id::text = n.variables->>'deliveryId'
      where d.reference = ${reference} and n.template_code = 'delivery.receiver_missed'`;
    expect(text?.n).toBe(1);
    // The receiver still sees their code (they may turn up), and can call the rider.
    const tracking = await logistics.getTrackingView(detail.trackingToken);
    expect(tracking?.deliveryCode).toBe(await dropoffCodeOf(reference));
    expect(tracking?.rider?.phone).toMatch(/^\+234/);
    await expect(logistics.setRiderOnline(rider, false, "req")).rejects.toThrow(/Finish or hand back/);

    // Too early to take it back.
    await expect(logistics.startReturn(rider, reference, "req")).rejects.toThrow(/wait/);
    await sql`update logistics.delivery_failures f set occurred_at = now() - interval '11 minutes' from logistics.deliveries d where d.id = f.delivery_id and d.reference = ${reference}`;
    await logistics.startReturn(rider, reference, "req");
    expect((await logistics.getRiderDashboard(rider)).activeJob?.status).toBe("returning");
    await expect(logistics.confirmReturn(rider, reference, "0000" === detail.pickupCode ? "1111" : "0000", "req")).rejects.toThrow(/not right/);
    await logistics.confirmReturn(rider, reference, detail.pickupCode!, "req");
    await logistics.confirmReturn(rider, reference, detail.pickupCode!, "req"); // replay is harmless

    const back = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(back.status).toBe("returned");
    expect(back.pickupCode).toBeNull();
    const history = await logistics.getRiderHistory(rider);
    expect(history[0]).toMatchObject({ reference, outcome: "returned" });
    expect(history[0]?.pay).not.toBeNull();
    const [earned] = await sql<{ n: number }[]>`
      select count(*)::int as n from finance.ledger_journals where kind = 'rider_earning' and reference_id = ${back.id}`;
    expect(earned?.n).toBe(1);
    expect((await logistics.getRiderDashboard(rider)).activeJob).toBeNull();
  });

  it("delivers after all if the receiver turns up while the rider waits", async () => {
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const reference = await newDelivery();
    await logistics.acceptJob(rider, reference, "req");
    const detail = await logistics.getOrganizationDelivery(owner, orgId, reference);
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    await logistics.reportMissedDropoff(rider, reference, { reason: "refused", calls: 0, note: null }, "req");
    await logistics.confirmDropoff(rider, reference, await dropoffCodeOf(reference), "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).status).toBe("delivered");
  });

  it("lets the sender choose a rider, keeps the job for them, and opens it again if they don't take it", async () => {
    await sql`update fleet.driver_availability set state = 'offline'`; // riders left online by earlier tests
    const a = await makeRider();
    const b = await makeRider();
    await logistics.setRiderOnline(a, true, "req");
    await logistics.setRiderOnline(b, true, "req");
    const reference = await newDelivery();
    const choice = await logistics.ridersToChoose(owner, reference, { organizationId: orgId });
    expect(choice.riders.map((r) => r.driverId)).toEqual(expect.arrayContaining([a.driverId, b.driverId]));
    expect(choice.requested).toBeNull();
    const stranger: Actor = { ...owner, userId: crypto.randomUUID(), memberships: [] };
    await expect(logistics.requestRider(stranger, reference, a.driverId!, "req", { organizationId: orgId })).rejects.toThrow();

    await logistics.requestRider(owner, reference, a.driverId!, "req", { organizationId: orgId });
    expect((await logistics.ridersToChoose(owner, reference, { organizationId: orgId })).requested?.until).toBeInstanceOf(Date);
    const seenByA = (await logistics.getRiderDashboard(a)).openJobs.find((j) => j.reference === reference);
    expect(seenByA?.requestedUntil).toBeInstanceOf(Date);
    expect((await logistics.getRiderDashboard(b)).openJobs.map((j) => j.reference)).not.toContain(reference); // kept for A
    await expect(logistics.acceptJob(b, reference, "req")).rejects.toThrow(/chose another rider/);

    // A says no: open to everyone again, and A can't be asked again for it.
    await logistics.declineJob(a, reference, "req");
    expect((await logistics.getRiderDashboard(b)).openJobs.map((j) => j.reference)).toContain(reference);
    expect((await logistics.ridersToChoose(owner, reference, { organizationId: orgId })).riders.map((r) => r.driverId)).not.toContain(a.driverId);

    // B is asked but doesn't answer in time: the background tidy-up opens it again.
    await logistics.requestRider(owner, reference, b.driverId!, "req", { organizationId: orgId });
    await sql`update logistics.delivery_assignments a set offer_expires_at = now() - interval '1 second', offered_at = now() - interval '6 minutes'
              from logistics.deliveries d where d.id = a.delivery_id and d.reference = ${reference} and a.status = 'offered'`;
    expect(await logistics.expireRiderRequests("req")).toBeGreaterThanOrEqual(1);
    expect((await logistics.ridersToChoose(owner, reference, { organizationId: orgId })).requested).toBeNull();

    // A new rider chosen and accepting gets the job.
    const c = await makeRider();
    await logistics.setRiderOnline(c, true, "req");
    await logistics.requestRider(owner, reference, c.driverId!, "req", { organizationId: orgId });
    await logistics.acceptJob(c, reference, "req");
    const taken = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(taken.status).toBe("assigned");
    const [row] = await sql<{ status: string }[]>`
      select a.status from logistics.delivery_assignments a join logistics.deliveries d on d.id = a.delivery_id
      where d.reference = ${reference} and a.driver_id = ${c.driverId}`;
    expect(row?.status).toBe("accepted");
    expect((await logistics.ridersToChoose(owner, reference, { organizationId: orgId })).riders).toEqual([]);
    for (const r of [a, b]) await logistics.setRiderOnline(r, false, "req");
  });
});
