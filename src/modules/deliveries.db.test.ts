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
  /** The receiver's code, read straight from the database (businesses never see it). */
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

  it("limits a branch manager to deliveries from their assigned branch", async () => {
    await orgs.addBranch(owner, orgId, {
      branchName: "Dugbe", cityId: ibadanId, line1: "4 Dugbe Road", area: "Dugbe", landmark: "Near the market",
      phone: "+2348031230001", latitude: DUGBE.latitude, longitude: DUGBE.longitude, accuracyM: 20,
    }, "req");
    const [otherBranch] = await sql<{ id: string }[]>`select id from org.vendor_branches where organization_id = ${orgId} and name = 'Dugbe'`;
    const otherInput = request({ branchId: otherBranch!.id });
    const otherQuote = await logistics.quoteDelivery(owner, orgId, otherInput, "req");
    const otherDelivery = await logistics.createDeliveryRequest(owner, orgId, otherQuote.quoteId, otherInput, "req");
    const branchManager: Actor = { ...owner, memberships: [{ organizationId: orgId, role: "branch_manager", branchIds: [branchId] }] };
    const visible = await logistics.listOrganizationDeliveries(branchManager, orgId);
    expect(visible.some((d) => d.reference === otherDelivery.reference)).toBe(false);
    await expect(logistics.getOrganizationDelivery(branchManager, orgId, otherDelivery.reference)).rejects.toThrow();
    await expect(logistics.cancelDelivery(branchManager, orgId, otherDelivery.reference, "req")).rejects.toThrow();
  });
  it("creates the delivery once, even if confirm is pressed twice", async () => {
    const a = await logistics.createDeliveryRequest(owner, orgId, quoteId, request(), "req");
    const b = await logistics.createDeliveryRequest(owner, orgId, quoteId, request(), "req");
    expect(b.reference).toBe(a.reference);
    const detail = await logistics.getOrganizationDelivery(owner, orgId, a.reference);
    expect(detail.status).toBe("searching_for_driver");
    expect(detail.pickupCode).toMatch(/^\d{4}$/);
    expect(detail.dropoffCode).toBeNull(); // the receiver's code is never shown to the business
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
    if (approve) await sql`update fleet.drivers set profile_photo_path = ${driver!.id + "/profile-fixture.jpg"} where id = ${driver!.id}`;
    if (approve) await fleet.reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    return { userId, platformRoles: [], memberships: [], driverId: driver!.id, customerId: null, mfaVerifiedAt: null };
  };
  const newDelivery = async () => {
    const q = await logistics.quoteDelivery(owner, orgId, request(), "req");
    return (await logistics.createDeliveryRequest(owner, orgId, q.quoteId, request(), "req")).reference;
  };
  /** As if the delivery had been looking for a rider for over a minute. */
  const aMinuteLater = (reference: string) => sql`update logistics.deliveries set status_changed_at = now() - interval '61 seconds' where reference = ${reference}`;
  /** Puts an online rider on the map, this many metres north of the pickup (the Bodija branch). */
  const standNear = (rider: Actor, metresNorth: number) =>
    logistics.reportRiderPosition(rider, { latitude: BODIJA.latitude + metresNorth / 111_000, longitude: BODIJA.longitude, accuracyM: 10, headingDeg: null, speedKmh: null, recordedAt: new Date() });
  /** The offers for this job run out now, unanswered. */
  const offersRunOut = (reference: string) => sql`
    update logistics.delivery_assignments x set offer_expires_at = x.offered_at + interval '1 millisecond'
    from logistics.deliveries d where d.id = x.delivery_id and d.reference = ${reference} and x.status = 'offered'`;
  const offerOf = async (rider: Actor, reference: string) => (await logistics.getRiderDashboard(rider)).openJobs.find((j) => j.reference === reference)?.offer;

  it("ranks automatic offers using rating and service history, not distance alone", async () => {
    await sql`update fleet.driver_availability set state = 'offline'`;
    const rated = await makeRider();
    await logistics.setRiderOnline(rated, true, "req");
    await standNear(rated, 100);

    // Give this rider one completed, highly rated delivery as real history.
    const historyReference = await newDelivery();
    await logistics.getRiderDashboard(rated); // starts the automatic offer
    await logistics.acceptJob(rated, historyReference, "req");
    const historyDetail = await logistics.getOrganizationDelivery(owner, orgId, historyReference);
    await logistics.arriveAtPickup(rated, historyReference, "req");
    await logistics.confirmPickup(rated, historyReference, historyDetail.pickupCode!, "req");
    await logistics.confirmDropoff(rated, historyReference, await dropoffCodeOf(historyReference), "req");
    const [historyDelivery] = await sql<{ id: string }[]>`
      select id from logistics.deliveries where reference = ${historyReference}`;
    await sql`
      insert into engagement.reviews
        (organization_id, delivery_id, author_organization_id, target, driver_id, rating, comment, status)
      values
        (${orgId}, ${historyDelivery!.id}, ${orgId}, 'driver', ${rated.driverId!}, 5, 'Excellent delivery', 'published')`;

    // Four riders are equally close. The three best candidates receive the first wave.
    const others = [await makeRider(), await makeRider(), await makeRider()];
    await standNear(rated, 100);
    for (const rider of others) {
      await logistics.setRiderOnline(rider, true, "req");
      await standNear(rider, 100);
    }
    await sql`update fleet.driver_availability set changed_at = now()
              where driver_id = any(${[rated.driverId!, ...others.map((r) => r.driverId!)]}::uuid[])`;
    const nextReference = await newDelivery();
    await logistics.getRiderDashboard(others[0]!); // advances the dispatch wave
    const [decision] = await sql<{ candidates: { driverId: string; score: number }[] }[]>`
      select x.candidates
      from logistics.dispatch_decisions x
      join logistics.deliveries d on d.id = x.delivery_id
      where d.reference = ${nextReference} and x.outcome = 'offered'
      order by x.decided_at desc
      limit 1`;
    expect(decision?.candidates).toHaveLength(3);
    expect(decision?.candidates[0]?.driverId).toBe(rated.driverId);
    expect(decision?.candidates[0]?.score).toBeGreaterThan(decision?.candidates[1]?.score ?? 0);

    await logistics.acceptJob(rated, nextReference, "req");
    const assigned = await logistics.getOrganizationDelivery(owner, orgId, nextReference);
    expect(assigned.rider).toMatchObject({ ratingAverage: 5, ratingCount: 1 });
    const tracking = await logistics.getTrackingView(assigned.trackingToken);
    expect(tracking?.rider).toMatchObject({ ratingAverage: 5, ratingCount: 1 });

    await logistics.cancelDelivery(owner, orgId, nextReference, "req");
    await sql`update fleet.driver_availability set state = 'offline'`;
  });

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

    await expect(logistics.confirmDropoff(winner, reference, (await dropoffCodeOf(reference)), "req")).rejects.toThrow(/pickup code first/);
    await expect(logistics.confirmPickup(loser, reference, detail.pickupCode!, "req")).rejects.toThrow();
    const wrong = detail.pickupCode === "0000" ? "1111" : "0000";
    await expect(logistics.confirmPickup(winner, reference, wrong, "req")).rejects.toThrow(/arrived at pickup/);
    await logistics.arriveAtPickup(winner, reference, "req");
    await expect(logistics.confirmPickup(winner, reference, wrong, "req")).rejects.toThrow(/4 tries left/);
    await logistics.confirmPickup(winner, reference, detail.pickupCode!, "req");
    await expect(logistics.cancelDelivery(owner, orgId, reference, "req")).rejects.toThrow(/already collected/);
    await logistics.confirmDropoff(winner, reference, (await dropoffCodeOf(reference)), "req");
    await logistics.confirmDropoff(winner, reference, (await dropoffCodeOf(reference)), "req"); // replay is harmless

    const done = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(done.status).toBe("delivered");
    expect(done.history.map((h) => h.status)).toEqual(["pending", "searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit", "delivered"]);
    expect(done.pickupCode).toBeNull();
    expect(done.dropoffCode).toBeNull();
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
    await logistics.arriveAtPickup(rider, reference, "req");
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

    // The rider has phone alerts on, so they hear about the cancel straight away.
    await sql`insert into engagement.push_subscriptions (user_id, endpoint, p256dh, auth)
              values (${next.userId}, ${"https://push.example/" + crypto.randomUUID()}, ${"p".repeat(60)}, ${"a".repeat(20)})`;
    const stranger: Actor = { ...owner, userId: crypto.randomUUID(), memberships: [] };
    await expect(logistics.cancelDelivery(stranger, orgId, reference, "req")).rejects.toThrow();
    await logistics.cancelDelivery(owner, orgId, reference, "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).status).toBe("cancelled");
    const after = await logistics.getRiderDashboard(next);
    expect(after.activeJob).toBeNull();
    expect(after.cancelledJob).toMatchObject({ reference, by: "business" });
    const [alert] = await sql<{ n: number }[]>`
      select count(*)::int as n from engagement.notifications
      where template_code = 'rider.job_cancelled' and recipient_user_id = ${next.userId}`;
    expect(alert?.n).toBe(1);
    // The other rider (who handed it back earlier) isn't told about a job that isn't theirs.
    expect((await logistics.getRiderDashboard(rider)).cancelledJob).toBeNull();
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
    await logistics.arriveAtPickup(rider, reference, "req");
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

  it("keeps rider and business roles mutually exclusive", async () => {
    const rider = await makeRider(false);
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    await expect(
      orgs.registerBusiness(rider.userId, { businessName: "Rider Shop", vendorType: "restaurant", sellsOnMarketplace: false, usesLogistics: true, branchName: "Main", cityId: city!.id, line1: "1 Road", area: null, landmark: "Near the gate", phone: "+2348031230099", ...BODIJA, accuracyM: null }, "req"),
    ).rejects.toThrow(/already a rider account/);
    const fleet = await import("@/modules/fleet/server");
    await expect(
      fleet.applyAsRider(owner.userId, { phone: "+2348031230098", cityId: city!.id, vehicleType: "motorcycle", plateNumber: "OWN-123", make: null, model: null, color: null }, "req"),
    ).rejects.toThrow(/already a business account/);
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

  it("records rider earnings at completion and prevents immediate admin payout during settlement", async () => {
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
    await logistics.arriveAtPickup(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, codes.pickupCode!, "req");
    const { pay } = await logistics.confirmDropoff(rider, reference, (await dropoffCodeOf(reference)), "req");
    expect(pay?.amount_minor).toBe(row!.pay.toString());
    await logistics.confirmDropoff(rider, reference, (await dropoffCodeOf(reference)), "req"); // replay: paid once only

    const earnings = await payments.getRiderEarnings(rider);
    expect(earnings.owed.amount_minor).toBe(row!.pay.toString());
    expect(earnings.today.amount_minor).toBe(row!.pay.toString());
    expect(earnings.completed[0]?.reference).toBe(reference);

    const balances = await payments.listRiderBalances(admin);
    expect(balances.find((b) => b.driverId === rider.driverId)?.owed.amount_minor).toBe(row!.pay.toString());
    await expect(payments.recordManualRiderPayout(admin, rider.driverId!, row!.pay + 1n, "GTB transfer", "req")).rejects.toThrow(/withdrawable balance/);
    const stale = { ...admin, mfaVerifiedAt: new Date(Date.now() - 60 * 60 * 1000) };
    await expect(payments.recordManualRiderPayout(stale, rider.driverId!, row!.pay, "GTB transfer", "req")).rejects.toThrow(/authenticator code again/);
    // A delivery completed moments ago must remain pending for the full 24-hour settlement period.
    await expect(payments.recordManualRiderPayout(admin, rider.driverId!, row!.pay, "GTB transfer 28 Sept", "req")).rejects.toThrow(/24 hours before payout/);
    const after = await payments.getRiderEarnings(rider);
    expect(after.owed.amount_minor).toBe(row!.pay.toString());
    expect(after.payouts).toHaveLength(0);
    await expect(payments.getRiderEarnings(owner)).rejects.toThrow();

    // A day passes (test only: the ledger is append-only, so step around that rule here), then the rider is paid out.
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`
        update finance.ledger_journals j set occurred_at = j.occurred_at - interval '25 hours'
        where j.kind = 'rider_earning' and exists (
          select 1 from finance.ledger_entries e join finance.ledger_accounts a on a.id = e.account_id
          where e.journal_id = j.id and a.owner_type = 'driver' and a.owner_id = ${rider.driverId!})`;
    });
    await payments.recordManualRiderPayout(admin, rider.driverId!, row!.pay, "GTB transfer", "req");
    // The weekly statement adds up: start + earned - withdrawn + put back + corrections = end, and the withdrawal is listed.
    const week = await logistics.getRiderStatement(rider);
    const n = (m: { amount_minor: string }) => BigInt(m.amount_minor);
    expect(n(week.openingBalance) + n(week.earned) - n(week.withdrawn) + n(week.returned) + n(week.other)).toBe(n(week.closingBalance));
    expect(n(week.withdrawn)).toBe(row!.pay);
    expect(week.closingBalance.amount_minor).toBe("0");
    expect(week.withdrawals).toHaveLength(1);
    expect(week.withdrawals[0]).toMatchObject({ status: "paid" });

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

    await logistics.arriveAtPickup(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    await logistics.confirmDropoff(rider, reference, (await dropoffCodeOf(reference)), "req");
    const done = await logistics.getTrackingView(detail.trackingToken);
    expect(done?.status).toBe("delivered");
    expect(done?.deliveryCode).toBeNull();
    expect(done?.riderPosition).toBeNull();
    expect(done?.rider).toBeNull();
  });

  it("keeps a rider history and adds up the money per day", async () => {
    await sql`update fleet.driver_availability set state = 'offline'`; // riders left online by earlier tests
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const kept = await newDelivery();
    await logistics.acceptJob(rider, kept, "req");
    const c = await logistics.getOrganizationDelivery(owner, orgId, kept);
    await logistics.arriveAtPickup(rider, kept, "req");
    await logistics.confirmPickup(rider, kept, c.pickupCode!, "req");
    await logistics.confirmDropoff(rider, kept, (await dropoffCodeOf(kept)), "req");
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

    // The rider's dashboard numbers follow from exactly these three jobs.
    const stats = await logistics.getRiderStats(rider);
    expect(stats.today).toEqual({ pay: history[1]!.pay, jobs: 1 });
    expect(stats.week.jobs).toBe(1);
    expect(stats.month.jobs).toBe(1);
    expect(stats.lifetimeJobs).toBe(1);
    expect(stats.offers).toEqual({ accepted: 2, declined: 1, missed: 0, acceptanceRate: 67 });
    expect(stats.jobs).toEqual({ completed: 1, handedBack: 1, lateToPickup: 0, completionRate: 50 });
    expect(stats.lastSevenDays).toHaveLength(7);
    expect(stats.lastSevenDays.at(-1)).toMatchObject({ pay: history[1]!.pay, jobs: 1 });
    expect(stats.lastSevenDays.slice(0, 6).every((d) => d.jobs === 0)).toBe(true);
    expect(stats.riderShareBps).toBeGreaterThan(0);
    // Each paid job shows how its fee was split; the parts add up.
    const jobs = await logistics.listRiderJobPay(rider);
    expect(jobs.map((j) => j.reference)).toEqual([kept]);
    expect(jobs[0]!.pay).toEqual(history[1]!.pay);
    expect(BigInt(jobs[0]!.pay.amount_minor) + BigInt(jobs[0]!.deliverr.amount_minor)).toBe(BigInt(jobs[0]!.fee.amount_minor));
    expect(jobs[0]!.outcome).toBe("delivered");
    await expect(logistics.getRiderStats(owner)).rejects.toThrow();
    await expect(logistics.listRiderJobPay(owner)).rejects.toThrow();

    // This week's statement: one paid job, nothing before it, nothing withdrawn.
    const statement = await logistics.getRiderStatement(rider);
    expect(statement.isCurrentWeek).toBe(true);
    expect(statement.earned).toEqual(history[1]!.pay);
    expect(statement.paidJobs).toBe(1);
    expect(statement.openingBalance.amount_minor).toBe("0");
    expect(statement.closingBalance).toEqual(history[1]!.pay);
    expect(statement.withdrawals).toEqual([]);
    expect(statement.days).toHaveLength(7);
    expect(statement.days.reduce((n, d) => n + d.jobs, 0)).toBe(1);
    expect(statement.previousWeek).toBeNull(); // joined this week
    expect(statement.nextWeek).toBeNull();
    // Odd or future weeks fall back to this week.
    expect((await logistics.getRiderStatement(rider, "not-a-date")).week).toBe(statement.week);
    expect((await logistics.getRiderStatement(rider, "2999-01-04")).week).toBe(statement.week);
    const lastWeek = await logistics.getRiderStatement(rider, new Date(Date.parse(`${statement.week}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10));
    expect(lastWeek.isCurrentWeek).toBe(false);
    expect(lastWeek.nextWeek).toBe(statement.week);
    expect(lastWeek.paidJobs).toBe(0);
    await expect(logistics.getRiderStatement(owner)).rejects.toThrow();

    // One job's details: route, what happened in order, and the fee split.
    const detail = await logistics.getRiderJob(rider, kept);
    expect(detail.outcome).toBe("delivered");
    expect(detail.pay).toEqual({ fee: jobs[0]!.fee, pay: jobs[0]!.pay, deliverr: jobs[0]!.deliverr });
    const labels = detail.timeline.map((t) => t.label);
    expect(labels.slice(0, 2)).toEqual(["Job offered to you", "You accepted"]);
    expect(labels).toEqual(expect.arrayContaining(["Arrived at the pickup", "Picked up the package", "Delivered"]));
    expect(labels.indexOf("Picked up the package")).toBeLessThan(labels.indexOf("Delivered"));
    expect(detail.timeline.map((t) => t.at.getTime())).toEqual([...detail.timeline.map((t) => t.at.getTime())].sort((a, b) => a - b));
    expect(detail.pickup.line1).not.toBe("");
    const back = await logistics.getRiderJob(rider, handedBack);
    expect(back).toMatchObject({ outcome: "handed_back", releaseReason: "Problem with my motorcycle", pay: null });
    // A job the rider only declined, or another rider's job, can't be opened.
    await expect(logistics.getRiderJob(rider, skipped)).rejects.toThrow();
    const stranger = await makeRider();
    await expect(logistics.getRiderJob(stranger, kept)).rejects.toThrow();
    await expect(logistics.getRiderJob(owner, kept)).rejects.toThrow();

    const payments = await import("@/modules/payments/server");
    const report = await payments.getMoneyReport(admin);
    const today = report.days[0]!;
    expect(today.delivered).toBeGreaterThanOrEqual(1);
    expect(today.kept).toBe(today.fees - today.riderPay + today.commission);
    expect(report.totals.today.kept).toBe(today.kept);
    expect(report.days).toHaveLength(31);
    await expect(payments.getMoneyReport(owner)).rejects.toThrow();
    await expect(logistics.getRiderHistory(owner)).rejects.toThrow();
  });

  it("shows riders where jobs are waiting and where it is usually busy, by area only", async () => {
    await sql`update fleet.driver_availability set state = 'offline'`; // riders left online by earlier tests
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const before = await logistics.getRiderBusyAreas(rider);
    const waiting = await newDelivery();
    const [stop] = await sql<{ area: string | null }[]>`
      select s.area from logistics.delivery_stops s join logistics.deliveries d on d.id = s.delivery_id
      where d.reference = ${waiting} and s.kind = 'pickup'`;
    const areaName = stop?.area?.trim() || "Other areas";
    const now = await logistics.getRiderBusyAreas(rider);
    expect(now.waitingTotal).toBe(before.waitingTotal + 1);
    expect(now.waitingNow.find((w) => w.area === areaName)?.jobs).toBeGreaterThanOrEqual(1);
    // Taken jobs stop counting as waiting, and start counting towards "usually busy at this time".
    await logistics.acceptJob(rider, waiting, "req");
    const after = await logistics.getRiderBusyAreas(rider);
    expect(after.waitingTotal).toBe(before.waitingTotal);
    expect(after.usuallyBusy.find((w) => w.area === areaName)?.jobs).toBeGreaterThanOrEqual(1);
    // Only area names and counts: nothing about addresses or people.
    for (const row of [...after.waitingNow, ...after.usuallyBusy]) expect(Object.keys(row).sort()).toEqual(["area", "jobs"]);
    expect(after.hour).toBeGreaterThanOrEqual(0);
    expect(after.hour).toBeLessThan(24);
    await logistics.releaseJob(rider, waiting, "vehicle_problem", "req");
    await expect(logistics.getRiderBusyAreas(owner)).rejects.toThrow();
  });

  it("lets the business choose a rider: the job is kept for them, and opens again if they say no or don't answer", async () => {
    await sql`update fleet.driver_availability set state = 'offline'`; // riders left online by earlier tests
    const a = await makeRider();
    const b = await makeRider();
    for (const r of [a, b]) await logistics.setRiderOnline(r, true, "req");
    const reference = await newDelivery();
    // For the first minute the app looks by itself: nobody to choose yet.
    const early = await logistics.ridersToChoose(owner, reference, { organizationId: orgId });
    expect(early.canChoose).toBe(false);
    expect(early.riders).toEqual([]);
    await expect(logistics.requestRider(owner, reference, a.driverId!, "req", { organizationId: orgId })).rejects.toThrow(/matching this delivery automatically/);
    await aMinuteLater(reference);
    const first = await logistics.ridersToChoose(owner, reference, { organizationId: orgId });
    expect(first.canChoose).toBe(true);
    expect(first.riders.map((r) => r.driverId)).toEqual(expect.arrayContaining([a.driverId, b.driverId]));
    expect(first.request).toBeNull();
    const stranger: Actor = { ...owner, userId: crypto.randomUUID(), memberships: [] };
    await expect(logistics.requestRider(stranger, reference, a.driverId!, "req", { organizationId: orgId })).rejects.toThrow();

    // Ask A: kept for A; B can't see or take it.
    await logistics.requestRider(owner, reference, a.driverId!, "req", { organizationId: orgId });
    expect((await logistics.ridersToChoose(owner, reference, { organizationId: orgId })).request?.state).toBe("waiting");
    expect((await logistics.getRiderDashboard(a)).openJobs.find((j) => j.reference === reference)?.requestedUntil).toBeInstanceOf(Date);
    expect((await logistics.getRiderDashboard(b)).openJobs.map((j) => j.reference)).not.toContain(reference);
    await expect(logistics.acceptJob(b, reference, "req")).rejects.toThrow(/offered to other riders/);

    // A says no: open to everyone at once, and A isn't offered again.
    await logistics.declineJob(a, reference, "req");
    const after = await logistics.ridersToChoose(owner, reference, { organizationId: orgId });
    expect(after.request?.state).toBe("declined");
    expect(after.riders.map((r) => r.driverId)).not.toContain(a.driverId);
    expect((await logistics.getRiderDashboard(b)).openJobs.map((j) => j.reference)).toContain(reference);

    // Ask B, who doesn't answer in time: the request runs out by itself.
    await logistics.requestRider(owner, reference, b.driverId!, "req", { organizationId: orgId });
    await sql`update logistics.delivery_assignments x set offer_expires_at = now() - interval '1 second', offered_at = now() - interval '2 seconds'
              from logistics.deliveries d where d.id = x.delivery_id and d.reference = ${reference} and x.status = 'offered'`;
    expect((await logistics.ridersToChoose(owner, reference, { organizationId: orgId })).request?.state).toBe("ran_out");

    // A new rider is asked and accepts.
    const c = await makeRider();
    await logistics.setRiderOnline(c, true, "req");
    await logistics.requestRider(owner, reference, c.driverId!, "req", { organizationId: orgId });
    await logistics.acceptJob(c, reference, "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).status).toBe("assigned");
    const open = await sql<{ n: number }[]>`
      select count(*)::int as n from logistics.delivery_assignments x join logistics.deliveries d on d.id = x.delivery_id
      where d.reference = ${reference} and x.status = 'offered'`;
    expect(open[0]?.n).toBe(0); // no request left hanging
    expect((await logistics.ridersToChoose(owner, reference, { organizationId: orgId })).riders).toEqual([]);
    for (const r of [a, b]) await logistics.setRiderOnline(r, false, "req"); // c is now on the job
  });

  it("offers a new job to the three nearest free riders at once; the first to accept gets it", async () => {
    await sql`update fleet.driver_availability set state = 'offline'`;
    const [a, b, c, late, far, unseen] = [await makeRider(), await makeRider(), await makeRider(), await makeRider(), await makeRider(), await makeRider()];
    // a, b and c stand together by the pickup; "late" joins them last; "far" is 5 km off; "unseen" has no location.
    for (const r of [a, b, c]) {
      await logistics.setRiderOnline(r, true, "req");
      await standNear(r, 100);
    }
    await logistics.setRiderOnline(far, true, "req");
    await standNear(far, 5000);
    await logistics.setRiderOnline(unseen, true, "req");
    await sql`update fleet.driver_availability set changed_at = now() - interval '10 minutes' where state = 'online'`;
    await logistics.setRiderOnline(late, true, "req");
    await standNear(late, 100);

    const reference = await newDelivery();
    for (const r of [a, b, c]) expect(await offerOf(r, reference)).toBe("nearest");
    // Equally near, but free for the shortest time: not in the first three. Further away or not on the map: not asked either.
    for (const r of [late, far, unseen]) expect(await offerOf(r, reference)).toBeUndefined();
    await expect(logistics.acceptJob(far, reference, "req")).rejects.toThrow(/offered to other riders/);

    await logistics.acceptJob(b, reference, "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).rider?.name).toBeTruthy();
    expect(await offerOf(a, reference)).toBeUndefined();
    await expect(logistics.acceptJob(a, reference, "req")).rejects.toThrow(/another rider has already taken/);
    // Losing the race is not "not answering": a and c stay online.
    const online = await sql<{ driver_id: string }[]>`select driver_id from fleet.driver_availability where state = 'online'`;
    expect(online.map((o) => o.driver_id)).toEqual(expect.arrayContaining([a.driverId, c.driverId]));
    await logistics.releaseJob(b, reference, "vehicle_problem", "req"); // free everyone for the next tests
    await logistics.cancelDelivery(owner, orgId, reference, "req");
    await sql`update fleet.driver_availability set state = 'offline'`;
  });

  it("moves on to the next riders when the nearest say no or don't answer, then opens the job to everyone", async () => {
    await sql`update fleet.driver_availability set state = 'offline'`;
    const [n1, n2, n3, far, unseen] = [await makeRider(), await makeRider(), await makeRider(), await makeRider(), await makeRider()];
    for (const r of [n1, n2, n3, far, unseen]) await logistics.setRiderOnline(r, true, "req");
    for (const r of [n1, n2, n3]) await standNear(r, 150);
    await standNear(far, 4000);

    const first = await newDelivery();
    expect(await offerOf(far, first)).toBeUndefined();
    // n1 says no: the others still have their offers, so nothing moves yet.
    await logistics.declineJob(n1, first, "req");
    expect(await offerOf(n2, first)).toBe("nearest");
    expect(await offerOf(far, first)).toBeUndefined();
    // n2 and n3 miss the offer window. The next rider is offered the job,
    // but both missed riders still see it and can accept it too.
    await offersRunOut(first);
    expect(await offerOf(far, first)).toBe("nearest");
    expect(await offerOf(n2, first)).toBeNull();
    expect(await offerOf(n3, first)).toBeNull();
    expect((await logistics.getRiderDashboard(n2)).openJobs.map((j) => j.reference)).toContain(first);
    await logistics.acceptJob(n2, first, "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, first)).status).toBe("assigned");
    await expect(logistics.acceptJob(n3, first, "req")).rejects.toThrow(/another rider has already taken/);
    expect((await logistics.getRiderDashboard(n1)).openJobs.map((j) => j.reference)).not.toContain(first); // explicitly declined
    await logistics.cancelDelivery(owner, orgId, first, "req");
    // Repeated missed offers do not take n1, n2 or n3 offline.
    const second = await newDelivery();
    for (const r of [n1, n2, n3]) expect(await offerOf(r, second)).toBe("nearest");
    await offersRunOut(second);
    await logistics.getRiderDashboard(far); // any page load moves things on
    const state = async (r: Actor) => (await sql<{ state: string }[]>`select state from fleet.driver_availability where driver_id = ${r.driverId!}`)[0]?.state;
    expect(await state(n2)).toBe("online");
    expect(await state(n3)).toBe("online");
    expect((await logistics.getRiderDashboard(n2)).openJobs.map((j) => j.reference)).toContain(second);
    expect(await state(n1)).toBe("online");
    await logistics.cancelDelivery(owner, orgId, second, "req");
    await sql`update fleet.driver_availability set state = 'offline'`;
  });

  it("brings a package back when the receiver can't be reached, and pays the rider", async () => {
    await sql`update fleet.driver_availability set state = 'offline'`;
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const reference = await newDelivery();
    await logistics.acceptJob(rider, reference, "req");
    const { pickupCode, trackingToken } = await logistics.getOrganizationDelivery(owner, orgId, reference);
    await expect(logistics.reportCantDeliver(rider, reference, { reason: "recipient_unreachable", calls: 2, note: null }, "req")).rejects.toThrow(/once you have the package/);
    await logistics.arriveAtPickup(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, pickupCode!, "req");

    await expect(logistics.reportCantDeliver(rider, reference, { reason: "recipient_unreachable", calls: 1, note: null }, "req")).rejects.toThrow(/at least twice/);
    await expect(logistics.reportCantDeliver(rider, reference, { reason: "other", calls: 0, note: " " }, "req")).rejects.toThrow(/what happened/);
    await logistics.reportCantDeliver(rider, reference, { reason: "recipient_unreachable", calls: 3, note: null }, "req");
    await logistics.reportCantDeliver(rider, reference, { reason: "recipient_unreachable", calls: 3, note: null }, "req"); // pressed twice: no harm
    const waiting = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(waiting.status).toBe("failed");
    expect(waiting.missed?.reason).toMatch(/isn't answering/);
    expect(waiting.pickupCode).toBe(pickupCode); // needed again for the return
    expect((await logistics.getTrackingView(trackingToken))?.riderPhone).toBeTruthy(); // the receiver can call the rider
    const job = (await logistics.getRiderDashboard(rider)).activeJob;
    expect(job?.missed?.canReturnNow).toBe(false);
    await expect(logistics.startReturn(rider, reference, "req")).rejects.toThrow(/wait/);

    // Ten minutes later nobody came: take it back, then hand it over with the pickup code.
    await sql`update logistics.delivery_failures f set occurred_at = now() - interval '11 minutes' from logistics.deliveries d where d.id = f.delivery_id and d.reference = ${reference}`;
    await logistics.startReturn(rider, reference, "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).status).toBe("returning");
    await expect(logistics.confirmReturn(rider, reference, pickupCode === "1234" ? "4321" : "1234", "req")).rejects.toThrow();
    await logistics.confirmReturn(rider, reference, pickupCode!, "req");
    const back = await logistics.getOrganizationDelivery(owner, orgId, reference);
    expect(back.status).toBe("returned");
    expect(back.missed).not.toBeNull();
    const [earned] = await sql<{ n: number }[]>`
      select count(*)::int as n from finance.ledger_journals j where j.reference_type = 'delivery' and j.reference_id = ${back.id} and j.kind = 'rider_earning'`;
    expect(earned?.n).toBe(1); // paid for the trip
    // The rider's earnings count the returned trip too, marked as returned.
    expect((await logistics.getRiderStats(rider)).today.jobs).toBe(1);
    expect((await logistics.listRiderJobPay(rider)).map((j) => [j.reference, j.outcome])).toEqual([[reference, "returned"]]);
    // History and the job's page say it was brought back (not "delivered"), and paid.
    const [returnedItem] = await logistics.getRiderHistory(rider);
    expect(returnedItem).toMatchObject({ reference, outcome: "returned" });
    expect(returnedItem!.pay).not.toBeNull();
    const returnedJob = await logistics.getRiderJob(rider, reference);
    expect(returnedJob.outcome).toBe("returned");
    expect(returnedJob.pay).not.toBeNull();
    expect(returnedJob.timeline.map((t) => t.label)).toContain("Returned to the sender");
    expect((await logistics.getRiderDashboard(rider)).activeJob).toBeNull(); // free for the next job
    await logistics.setRiderOnline(rider, false, "req");
  });

  it("delivers after all if the receiver turns up while the rider waits", async () => {
    const rider = await makeRider();
    await logistics.setRiderOnline(rider, true, "req");
    const reference = await newDelivery();
    await logistics.acceptJob(rider, reference, "req");
    await logistics.arriveAtPickup(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, (await logistics.getOrganizationDelivery(owner, orgId, reference)).pickupCode!, "req");
    await logistics.reportCantDeliver(rider, reference, { reason: "recipient_unavailable", calls: 0, note: null }, "req");
    await logistics.confirmDropoff(rider, reference, await dropoffCodeOf(reference), "req");
    expect((await logistics.getOrganizationDelivery(owner, orgId, reference)).status).toBe("delivered");
    await logistics.setRiderOnline(rider, false, "req");
  });
});
