import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Text messages for deliveries, against a real database. The SMS provider is
 * replaced by a stand-in. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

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

    const ownerId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${ownerId}, ${`sms-${ownerId.slice(0, 8)}@example.com`}, now())`;
    const orgs = await import("@/modules/organizations/server");
    const { slug } = await orgs.registerBusiness(ownerId, { businessName: "Text Test Shop", vendorType: "social_seller", sellsOnMarketplace: false, usesLogistics: true, branchName: "Dugbe", cityId: city!.id, line1: "3 Dugbe Road", area: "Dugbe", landmark: "Beside the bank", phone: "+2348031236666", latitude: 7.3886, longitude: 3.8912, accuracyM: 15 }, "req");
    const [org] = await sql<{ id: string; branch: string }[]>`select o.id, (select id from org.vendor_branches b where b.organization_id = o.id limit 1) as branch from org.organizations o where o.slug = ${slug}`;
    orgId = org!.id;
    branchId = org!.branch;
    owner = { userId: ownerId, platformRoles: [], memberships: [{ organizationId: orgId, role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };

    const riderId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${riderId}, ${`smsr-${riderId.slice(0, 8)}@example.com`}, now())`;
    const fleet = await import("@/modules/fleet/server");
    await fleet.applyAsRider(riderId, { phone: `+23481${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: city!.id, vehicleType: "motorcycle", plateNumber: `SMS${riderId.slice(0, 5).toUpperCase()}`, make: null, model: null, color: null }, "req");
    const [driver] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${riderId}`;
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
    await book();
    expect((await texts(customerPhone)).map((t) => t.template)).toContain("delivery.customer_on_the_way");
    const [riderPhone] = await sql<{ phone: string }[]>`select contact_phone_e164 as phone from fleet.drivers where id = ${rider.driverId}`;
    expect((await texts(riderPhone!.phone)).map((t) => t.template)).toEqual(["rider.new_job"]);
    await book(); // a second job within 10 minutes: no second alert for the same rider
    expect((await texts(riderPhone!.phone))).toHaveLength(1);

    await notifications.sendQueuedSms(100);
    expect((await texts(customerPhone)).every((t) => t.status === "suppressed" && t.last_error === "SMS is not set up yet")).toBe(true);
  });

  it("sends the tracking link and delivery code, and retries when the provider fails", async () => {
    vi.stubEnv("TERMII_API_KEY", "test-key");
    vi.stubEnv("TERMII_SENDER_ID", "QuickReach");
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
    const text = mine.at(-1)?.sms ?? "";
    expect(text).toContain(`/t/${detail.trackingToken}`);
    expect(text).toContain(detail.dropoffCode!);
    expect(text).toContain("Text Test Shop");
    expect((await texts(customerPhone)).at(-1)?.status).toBe("sent");

    // Picking up sends "on the way".
    await logistics.acceptJob(rider, reference, "req");
    await logistics.confirmPickup(rider, reference, detail.pickupCode!, "req");
    await notifications.sendQueuedSms(100);
    expect(sent.at(-1)?.sms).toContain("your rider has your package");
  });

  it("doesn't text about a delivery that was cancelled before sending", async () => {
    const reference = await book();
    await logistics.cancelDelivery(owner, orgId, reference, "req");
    vi.stubEnv("TERMII_API_KEY", "test-key");
    vi.stubEnv("TERMII_SENDER_ID", "QuickReach");
    const spy = vi.fn(async () => new Response(JSON.stringify({ message_id: "x" }), { status: 200 }));
    vi.stubGlobal("fetch", spy);
    await notifications.sendQueuedSms(100);
    const last = (await texts(customerPhone)).at(-1);
    expect(last?.status).toBe("suppressed");
    expect(last?.last_error).toBe("nothing to send");
  });
});
