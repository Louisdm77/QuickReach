import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Profiles: name and phone for everyone, business details for owners, a
 * rider's phone, and a customer's home address. Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("profiles (database)", () => {
  let identity: typeof import("@/modules/identity/server");
  let orders: typeof import("@/modules/orders/server");
  let sql: import("@/platform/db").Sql;
  const makeUser = async (prefix: string) => {
    const id = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${id}, ${`${prefix}-${id.slice(0, 8)}@example.com`}, now())`;
    return id;
  };
  const randomPhone = () => `080${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    identity = await import("@/modules/identity/server");
    orders = await import("@/modules/orders/server");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
  });

  it("saves a name and phone, and keeps the phone when the login changes", async () => {
    const userId = await makeUser("prof");
    const phone = randomPhone();
    await expect(identity.updateMyProfile(userId, { displayName: "A", phone: "" }, "req")).rejects.toThrow(/Enter your name/);
    await expect(identity.updateMyProfile(userId, { displayName: "Ada Obi", phone: "12345" }, "req")).rejects.toThrow(/valid Nigerian phone/);
    await identity.updateMyProfile(userId, { displayName: "  Ada   Obi ", phone }, "req");
    const profile = await identity.getProfile(userId);
    expect(profile?.displayName).toBe("Ada Obi");
    expect(profile?.phone).toBe(`+234${phone.slice(1)}`);
    // A login update (for example the email confirmed) must not wipe the saved phone.
    await sql`update auth.users set email_confirmed_at = now() where id = ${userId}`;
    const [row] = await sql<{ phone: string | null }[]>`select phone_e164 as phone from identity.users where id = ${userId}`;
    expect(row?.phone).toBe(`+234${phone.slice(1)}`);
    const other = await makeUser("prof2");
    await expect(identity.updateMyProfile(other, { displayName: "Someone Else", phone }, "req")).rejects.toThrow(/already on another/);
  });

  it("lets only the owner change the business name and phone", async () => {
    const orgs = await import("@/modules/organizations/server");
    const [org] = await sql<{ id: string; slug: string; owner: string; name: string }[]>`
      select o.id, o.slug::text as slug, m.user_id as owner, o.display_name as name from org.organizations o
      join org.organization_members m on m.organization_id = o.id and m.role_code = 'owner' where o.slug = 'amala-spot'`;
    const owner: Actor = { userId: org!.owner, platformRoles: [], memberships: [{ organizationId: org!.id, role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };
    const staff: Actor = { ...owner, memberships: [{ organizationId: org!.id, role: "staff", branchIds: null }] };
    await expect(orgs.updateBusinessDetails(staff, org!.id, { name: "Hijacked", phone: "08031234567" }, "req")).rejects.toThrow();
    await orgs.updateBusinessDetails(owner, org!.id, { name: "Amala Spot Bodija", phone: "0803 123 4567" }, "req");
    const view = await orgs.getBusinessOverview(owner, org!.slug);
    expect(view.name).toBe("Amala Spot Bodija");
    expect(view.contactPhone).toBe("+2348031234567");
    expect(view.canEditDetails).toBe(true);
    await orgs.updateBusinessDetails(owner, org!.id, { name: org!.name, phone: "0803 123 4567" }, "req");
  });

  it("changes the phone riders are called on", async () => {
    const fleet = await import("@/modules/fleet/server");
    const userId = await makeUser("rphone");
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    await fleet.applyAsRider(userId, { phone: `+23484${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: city!.id, vehicleType: "motorcycle", plateNumber: `PH${userId.slice(0, 6).toUpperCase()}`, make: null, model: null, color: "Red" }, "req");
    const phone = randomPhone();
    await fleet.updateMyRiderPhone(userId, phone, "req");
    expect((await fleet.getMyRiderProfile(userId))?.phone).toBe(`+234${phone.slice(1)}`);
  });

  it("saves a customer's home address and replaces the old one", async () => {
    const userId = await makeUser("addr");
    await orders.becomeCustomer(userId, "req");
    const [c] = await sql<{ id: string }[]>`select id from identity.customers where user_id = ${userId}`;
    const me: Actor = { userId, platformRoles: [], memberships: [], driverId: null, customerId: c!.id, mfaVerifiedAt: null };
    expect(await orders.getMyAddress(me)).toBeNull();
    await expect(orders.saveMyAddress(me, { line1: "x", area: null, landmark: null, latitude: 7.4, longitude: 3.9, accuracyM: null }, "req")).rejects.toThrow(/Enter your address/);
    await orders.saveMyAddress(me, { line1: "12 Ring Road", area: "Ring Road", landmark: "Near the roundabout", latitude: 7.3686, longitude: 3.8712, accuracyM: 12 }, "req");
    const home = await orders.getMyAddress(me);
    expect(home).toMatchObject({ line1: "12 Ring Road", area: "Ring Road", city: "Ibadan", accuracyM: 12 });
    expect(home?.latitude).toBeCloseTo(7.3686, 4);
    await orders.saveMyAddress(me, { line1: "2 Bodija Estate", area: null, landmark: null, latitude: 7.4352, longitude: 3.9133, accuracyM: null }, "req");
    expect((await orders.getMyAddress(me))?.line1).toBe("2 Bodija Estate");
    const [{ live } = { live: 0 }] = await sql<{ live: number }[]>`select count(*)::int as live from geo.addresses where owner_user_id = ${userId} and archived_at is null`;
    expect(live).toBe(1);
    const notCustomer: Actor = { ...me, customerId: null };
    await expect(orders.getMyAddress(notCustomer)).rejects.toThrow();
  });

  it("gives riders and businesses a public profile link", async () => {
    const fleet = await import("@/modules/fleet/server");
    const orgs = await import("@/modules/organizations/server");
    const userId = await makeUser("pubrider");
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    await fleet.applyAsRider(userId, { phone: `+23485${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: city!.id, vehicleType: "motorcycle", plateNumber: `PB${userId.slice(0, 6).toUpperCase()}`, make: "Bajaj", model: null, color: "Red" }, "req");
    const code = await fleet.myRiderPublicCode(userId);
    expect(code).toMatch(/^[a-z0-9]{10}$/);
    const rider = await fleet.getPublicRider(code!);
    expect(rider).toMatchObject({ active: false, city: "Ibadan", vehicle: { color: "Red", make: "Bajaj" } });
    expect(JSON.stringify(rider)).not.toContain("+234"); // no phone number
    expect(await fleet.getPublicRider("nope")).toBeNull();

    const business = await orgs.getPublicBusiness("amala-spot");
    expect(business?.name).toBeTruthy();
    expect(await orgs.getPublicBusiness("personal-sends")).toBeNull();
    expect(await orgs.getPublicBusiness("../etc")).toBeNull();

    const { qrDataUrl } = await import("@/platform/qr");
    expect(await qrDataUrl("http://localhost:3000/r/abc")).toMatch(/^data:image\/svg\+xml;base64,/);
  });
});
