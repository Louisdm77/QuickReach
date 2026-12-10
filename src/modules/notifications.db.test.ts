import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Text messages for deliveries, against a real database. The SMS provider is
 * replaced by a stand-in. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

// Phone notifications: the push service is replaced by a stand-in that says
// which browsers have gone away.
const gone = new Set<string>();
const pushed: { endpoint: string; title: string; url: string }[] = [];
vi.mock("@/platform/push", () => ({
  pushPublicKey: async () => "BTestPublicKey",
  sendPush: async (to: { endpoint: string }, message: { title: string; url: string }) => {
    if (gone.has(to.endpoint)) return "gone";
    pushed.push({ endpoint: to.endpoint, title: message.title, url: message.url });
    return "sent";
  },
}));

describe.skipIf(!url)("delivery text messages (database)", () => {
  let logistics: typeof import("@/modules/logistics/server");
  let notifications: typeof import("@/modules/notifications/server");
  let sql: import("@/platform/db").Sql;
  let owner: Actor;
  let orgId = "";
  let branchId = "";
  let rider: Actor;
  const admin: Actor = { userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };
  const customerPhone = `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const request = () => ({
    branchId, recipientName: "Text Customer", recipientPhone: customerPhone, line1: "5 Dugbe Market Road", area: "Dugbe", landmark: "Beside the filling station",
    instructions: null, latitude: 7.3886, longitude: 3.8912, accuracyM: 20, sizeClass: "small" as const, priority: "standard" as const, packageDescription: null, externalReference: null,
  });
  const book = async () => {
    const q = await logistics.quoteDelivery(owner, orgId, request(), "req");
    return (await logistics.createDeliveryRequest(owner, orgId, q.quoteId, request(), "req")).reference;
  };
  const texts = async (phone: string) =>
    sql<{ template: string; status: string; last_error: string | null }[]>`
      select template_code as template, status, last_error from engagement.notifications where recipient_phone_e164 = ${phone} order by created_at`;

  // Keep tests independent even if a previous test was interrupted mid-delivery.
  beforeEach(async () => {
    if (!rider?.driverId) return;
    const active = await sql<{
      reference: string;
      status: string;
      pickupCode: string | null;
      dropoffCode: string | null;
    }[]>`
      select d.reference, d.status,
             c.pickup_code as "pickupCode", c.dropoff_code as "dropoffCode"
      from logistics.deliveries d
      left join logistics.delivery_codes c on c.delivery_id = d.id
      where d.assigned_driver_id = ${rider.driverId}
        and d.status in ('assigned', 'at_pickup', 'picked_up', 'in_transit')
      order by d.created_at
    `;
    for (const job of active) {
      if (job.status === "assigned") await logistics.acceptJob(rider, job.reference, "req");
      if (job.status === "assigned") await logistics.arriveAtPickup(rider, job.reference, "req");
      if ((job.status === "assigned" || job.status === "at_pickup") && job.pickupCode) {
        await logistics.confirmPickup(rider, job.reference, job.pickupCode, "req");
      }
      if (job.dropoffCode) await logistics.confirmDropoff(rider, job.reference, job.dropoffCode, "req");
    }
  });

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    logistics = await import("@/modules/logistics/server");
    notifications = await import("@/modules/notifications/server");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    const geo = await import("@/modules/geo/server");
    const pricing = await import("@/modules/pricing/server");
    await geo.setDeliveryArea(admin, city!.id, { latitude: 7.3775, longitude: 3.947, radiusKm: 25 }, "req");
    await pricing.savePriceSettings(admin, city!.id, { baseFeeMinor: 50_000n, perKmMinor: 15_000n, minimumMinor: 100_000n, maximumMinor: null, expressSurchargeMinor: null, largeSurchargeMinor: null, bulkySurchargeMinor: null }, "req");
    await geo.setCityStatus(admin, city!.id, "pilot", "req").catch(() => undefined);
    // Other test files leave riders online; only this file's rider should be.
    await sql`update fleet.driver_availability set state = 'offline'`;
    // Other test files (and earlier runs) leave texts queued that nobody sends; this file sends a
    // hundred at a time, oldest first, and must reach its own.
    await sql`update engagement.notifications set status = 'suppressed', last_error = 'left over from another test' where channel = 'sms' and status in ('queued', 'failed')`;

    const ownerId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${ownerId}, ${`sms-${ownerId.slice(0, 8)}@example.com`}, now())`;
    const orgs = await import("@/modules/organizations/server");
    const { slug } = await orgs.registerBusiness(ownerId, { businessName: "Text Test Shop", vendorType: "social_seller", sellsOnMarketplace: false, usesLogistics: true, branchName: "Dugbe", cityId: city!.id, line1: "3 Dugbe Road", area: "Dugbe", landmark: "Beside the bank", phone: "+2348031236666", latitude: 7.3886, longitude: 3.8912, accuracyM: 15 }, "req");
    const [org] = await sql<{ id: string; branch: string }[]>`select o.id, (select id from org.vendor_branches b where b.organization_id = o.id limit 1) as branch from org.organizations o where o.slug = ${slug}`;
    orgId = org!.id;
    branchId = org!.branch;
    await orgs.reviewBusiness(admin, orgId, { decision: "approve", note: "notification test fixture" }, "req");
    owner = { userId: ownerId, platformRoles: [], memberships: [{ organizationId: orgId, role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };

    const riderId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${riderId}, ${`smsr-${riderId.slice(0, 8)}@example.com`}, now())`;
    const fleet = await import("@/modules/fleet/server");
    await fleet.applyAsRider(riderId, { phone: `+23481${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: city!.id, vehicleType: "motorcycle", plateNumber: `SMS${riderId.slice(0, 5).toUpperCase()}`, make: null, model: null, color: null }, "req");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${riderId}`;
    await sql`update fleet.drivers set profile_photo_path = ${driver!.id + "/profile-fixture.jpg"} where id = ${driver!.id}`;
    await fleet.reviewRider(admin, driver!.id, { decision: "approve", note: null, checkedInPerson: true }, "req");
    rider = { userId: riderId, platformRoles: [], memberships: [], driverId: driver!.id, customerId: null, mfaVerifiedAt: null };
    await logistics.setRiderOnline(rider, true, "req");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
  });

  it("queues a text for the customer and free online riders; logs them when SMS isn't set up", async () => {
    // Riders left online and on the map by other test files would be offered the job first (no text for that).
    await sql`update fleet.driver_availability set state = 'offline' where driver_id <> ${rider.driverId!}`;
    await book();
    expect((await texts(customerPhone)).map((t) => t.template)).toContain("delivery.customer_on_the_way");
    const [riderPhone] = await sql<{ phone: string }[]>`select contact_phone_e164 as phone from fleet.drivers where id = ${rider.driverId}`;
    expect((await texts(riderPhone!.phone)).map((t) => t.template)).toEqual(["rider.new_job"]);
    await book(); // a second job within 10 minutes: no second alert for the same rider
    expect((await texts(riderPhone!.phone))).toHaveLength(1);

    await notifications.sendQueuedSms(100);
    expect((await texts(customerPhone)).every((t) => t.status === "suppressed" && t.last_error === "SMS is not set up yet")).toBe(true);
  });

  it("notifies the requesting customer when their rider starts travelling to pickup", async () => {
    await sql`update fleet.driver_availability set state = 'offline' where driver_id <> ${rider.driverId!}`;
    await sql`
      insert into engagement.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
      values (${owner.userId}, ${`https://push.example.test/${crypto.randomUUID()}`},
              'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', 'AAAAAAAAAAAAAAAAAAA=', 'test')
    `;
    const reference = await book();
    await logistics.acceptJob(rider, reference, "req");
    await logistics.markRiderOnWay(rider, reference, "req");

    const queued = await sql<{ template: string; message: { title: string; body: string } }[]>`
      select template_code as template, variables as message
      from engagement.notifications
      where recipient_user_id = ${owner.userId}
        and template_code = 'delivery.rider_on_way'
      order by created_at desc limit 1`;
    expect(queued[0]?.template).toBe("delivery.rider_on_way");
    expect(queued[0]?.message.title).toBe("Your rider is on the way");
    expect(queued[0]?.message.body).toContain("travelling to the pickup");

    // Complete this test's delivery so the rider is free for the next test.
    const detail = await logistics.getOrganizationDelivery(owner, orgId, reference);
    await logistics.arriveAtPickup(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    const [dropoff] = await sql<{ code: string }[]>`
      select c.dropoff_code as code
      from logistics.delivery_codes c
      join logistics.deliveries d on d.id = c.delivery_id
      where d.reference = ${reference}`;
    await logistics.confirmDropoff(rider, reference, dropoff!.code, "req");
  });

  it("sends the tracking link and delivery code, and retries when the provider fails", async () => {
    vi.stubEnv("TERMII_API_KEY", "test-key");
    vi.stubEnv("TERMII_SENDER_ID", "Deliverr");
    const sent: { to: string; sms: string }[] = [];
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
      if (fail) return new Response(JSON.stringify({ message: "provider down" }), { status: 503 });
      const body = JSON.parse(String(init?.body)) as { to: string; sms: string };
      sent.push(body);
      return new Response(JSON.stringify({ message_id: `m-${sent.length}`, message: "Successfully Sent" }), { status: 200 });
    }));
    const reference = await book();
    const detail = await logistics.getOrganizationDelivery(owner, orgId, reference);
    await notifications.sendQueuedSms(100);
    const failed = (await texts(customerPhone)).at(-1);
    expect(failed?.status).toBe("failed");

    fail = false;
    await sql`update engagement.notifications set next_attempt_at = now() where status = 'failed'`;
    await notifications.sendQueuedSms(100);
    const mine = sent.filter((m) => m.to === customerPhone.slice(1));
    const text = mine.find((m) => m.sms.includes(`/t/${detail.trackingToken}`))?.sms ?? "";
    expect(text).toContain(`/t/${detail.trackingToken}`);
    const [code] = await sql<{ c: string }[]>`select k.dropoff_code as c from logistics.delivery_codes k join logistics.deliveries d on d.id = k.delivery_id where d.reference = ${reference}`;
    expect(detail.dropoffCode).toBeNull(); // not shown to the business, only texted to the receiver
    expect(text).toContain(code!.c);
    expect(text).toContain("Text Test Shop");
    expect((await texts(customerPhone)).at(-1)?.status).toBe("sent");

    // Picking up sends "on the way".
    await logistics.acceptJob(rider, reference, "req");
    await logistics.arriveAtPickup(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    await notifications.sendQueuedSms(100);
    expect(sent.at(-1)?.sms).toContain("your rider has your package");

    // Complete this job here so a later test cannot accidentally select it
    // as an unrelated active delivery for the same rider.
    const [dropoff] = await sql<{ code: string }[]>`
      select c.dropoff_code as code
      from logistics.delivery_codes c
      join logistics.deliveries d on d.id = c.delivery_id
      where d.reference = ${reference}`;
    await logistics.confirmDropoff(rider, reference, dropoff!.code, "req");
  });

  it("doesn't text about a delivery that was cancelled before sending", async () => {
    const reference = await book();
    await logistics.cancelDelivery(owner, orgId, reference, "req");
    vi.stubEnv("TERMII_API_KEY", "test-key");
    vi.stubEnv("TERMII_SENDER_ID", "Deliverr");
    const spy = vi.fn(async () => new Response(JSON.stringify({ message_id: "x" }), { status: 200 }));
    vi.stubGlobal("fetch", spy);
    await notifications.sendQueuedSms(100);
    const last = (await texts(customerPhone)).at(-1);
    expect(last?.status).toBe("suppressed");
    expect(last?.last_error).toBe("nothing to send");
  });

  it("sends phone notifications to people who turned them on, and forgets browsers that went away", async () => {
    await sql`delete from engagement.notifications where recipient_user_id = ${rider.userId}`;
    await sql`delete from engagement.push_subscriptions where user_id in (${owner.userId}, ${rider.userId})`;

    const device = (who: string) => ({ endpoint: `https://push.example.com/${who}-${crypto.randomUUID()}`, p256dh: `B${"a".repeat(86)}`, auth: "abcdefghijklmnopqrstuv" });
    await expect(notifications.savePushSubscription(owner.userId, { endpoint: "http://insecure", p256dh: "x", auth: "y" }, null)).rejects.toThrow();
    const riderDevice = device("rider");
    const ownerDevice = device("owner");
    await notifications.savePushSubscription(rider.userId, riderDevice, "test");
    await notifications.savePushSubscription(owner.userId, ownerDevice, "test");
    expect(await notifications.countPushDevices(owner.userId)).toBe(1);

    const reference = await book();
    const queued = async (userId: string) =>
      sql<{ template: string; status: string }[]>`
        select template_code as template, status from engagement.notifications where recipient_user_id = ${userId} and channel = 'push' order by created_at`;
    expect((await queued(rider.userId)).map((n) => n.template)).toEqual(["rider.new_job"]);

    await logistics.acceptJob(rider, reference, "req");
    expect((await queued(owner.userId)).map((n) => n.template)).toContain("delivery.assigned");

    gone.add(riderDevice.endpoint);
    await notifications.sendQueuedPush(100);
    expect(pushed.some((p) => p.endpoint === ownerDevice.endpoint && p.url.includes(reference))).toBe(true);
    expect((await queued(owner.userId)).at(-1)?.status).toBe("sent");
    expect((await queued(rider.userId)).at(-1)?.status).toBe("suppressed");
    expect(await notifications.countPushDevices(rider.userId)).toBe(0);

    // Nobody who turned notifications off gets anything queued.
    await notifications.removePushSubscription(owner.userId, ownerDevice.endpoint);
    const detail = await logistics.getOrganizationDelivery(owner, orgId, reference);
    const before = (await queued(owner.userId)).length;
    await logistics.arriveAtPickup(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    expect((await queued(owner.userId)).length).toBe(before);
  });
});
