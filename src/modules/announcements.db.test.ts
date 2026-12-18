import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/** Admin announcements to riders, businesses and customers. Skipped without TEST_DATABASE_URL. */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("announcements (database)", () => {
  let ops: typeof import("@/modules/operations/server");
  let sql: import("@/platform/db").Sql;
  let ibadanId = "";
  let lagosId = "";
  const tag = crypto.randomUUID().slice(0, 6);
  const staff = (role: Actor["platformRoles"][number]["role"], cityIds: string[] | null): Actor => ({
    userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role, cityIds }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date(),
  });
  const id = async (suffix: string) => (await sql<{ id: string }[]>`select tests.id(${suffix}) as id`)[0]!.id;
  const got = async (userId: string, title: string) =>
    sql<{ template: string; url: string }[]>`
      select template_code as template, variables ->> 'url' as url from engagement.notifications
      where recipient_user_id = ${userId} and variables ->> 'title' = ${title}`;

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    ops = await import("@/modules/operations/server");
    sql = (await import("@/platform/db")).db();
    if ((await sql`select 1 from org.organizations where slug = 'amala-spot'`).length === 0) await sql`select tests.seed()`;
    const cities = await sql<{ id: string; slug: string }[]>`select id, slug from geo.cities`;
    ibadanId = cities.find((c) => c.slug === "ibadan")!.id;
    lagosId = cities.find((c) => c.slug === "lagos")?.id ?? crypto.randomUUID();
    for (const s of ["d1", "a1", "c1"]) {
      await sql`insert into engagement.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
                values (${await id(s)}, ${`https://push.example.test/${crypto.randomUUID()}`}, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', 'AAAAAAAAAAAAAAAAAAA=', 'test')`;
    }
  });

  it("sends to the chosen people only, with the right link, and records it", async () => {
    const admin = staff("super_admin", null);
    const title = `Rain in Ibadan ${tag}`;
    const preview = await ops.previewAnnouncement(admin, "riders", ibadanId);
    expect(preview.reachable).toBeGreaterThanOrEqual(1);
    expect(preview.people).toBeGreaterThanOrEqual(preview.reachable);
    await ops.sendAnnouncement(admin, { audience: "riders", cityId: ibadanId, title, body: "Ride carefully today." }, "req");
    expect(await got(await id("d1"), title)).toEqual([{ template: "announcement.riders", url: "/rider" }]);
    expect(await got(await id("a1"), title)).toEqual([]);
    expect(await got(await id("c1"), title)).toEqual([]);
    await expect(ops.sendAnnouncement(admin, { audience: "riders", cityId: ibadanId, title, body: "Ride carefully today." }, "req")).rejects.toThrow(/just sent/);

    const all = `Holiday hours ${tag}`;
    await ops.sendAnnouncement(admin, { audience: "everyone", cityId: null, title: all, body: "We're open on the public holiday." }, "req");
    expect((await got(await id("d1"), all)).map((n) => n.template)).toEqual(["announcement.riders"]);
    expect(await got(await id("a1"), all)).toEqual([{ template: "announcement.general", url: "/" }]);
    expect(await got(await id("c1"), all)).toEqual([{ template: "announcement.general", url: "/" }]);

    // Customers "in a city" are the ones who ordered there.
    const lagosOnly = `Lagos news ${tag}`;
    await ops.sendAnnouncement(admin, { audience: "customers", cityId: lagosId, title: lagosOnly, body: "Something for Lagos." }, "req").catch(() => undefined);
    expect(await got(await id("c1"), lagosOnly)).toEqual([]);

    const sent = await ops.listAnnouncements(admin);
    expect(sent.find((a) => a.title === title)).toMatchObject({ audience: "riders", body: "Ride carefully today." });
    const [audit] = await sql<{ n: number }[]>`select count(*)::int as n from platform.audit_log where action = 'announcement.sent' and after_state ->> 'title' = ${title}`;
    expect(audit!.n).toBe(1);
  });

  it("is limited to staff who may send them, and to their cities", async () => {
    const lagosManager = staff("ops_manager", [lagosId]);
    const input = { audience: "riders", cityId: ibadanId, title: `Not allowed ${tag}`, body: "Should not be sent." };
    await expect(ops.sendAnnouncement(lagosManager, input, "req")).rejects.toThrow();
    await expect(ops.sendAnnouncement(lagosManager, { ...input, cityId: null }, "req")).rejects.toThrow();
    await expect(ops.sendAnnouncement(staff("ops_agent", null), input, "req")).rejects.toThrow();
    await expect(ops.sendAnnouncement(staff("support_agent", null), input, "req")).rejects.toThrow();
    await expect(ops.listAnnouncements(staff("finance_admin", null))).rejects.toThrow();
    const admin = staff("super_admin", null);
    await expect(ops.sendAnnouncement(admin, { ...input, audience: "aliens" }, "req")).rejects.toThrow(/who/);
    await expect(ops.sendAnnouncement(admin, { ...input, title: "x" }, "req")).rejects.toThrow(/title/);
    await expect(ops.sendAnnouncement(admin, { ...input, body: "y".repeat(300) }, "req")).rejects.toThrow(/message/);
    expect(await got(await id("d1"), input.title)).toEqual([]);
  });
  it("shows a banner in the app to the right people until it is turned off", async () => {
    const admin = staff("super_admin", null);
    const riderActor: Actor = { userId: await id("d1"), platformRoles: [], memberships: [], driverId: await id("dd01"), customerId: null, mfaVerifiedAt: null };
    const shopActor: Actor = { userId: await id("a1"), platformRoles: [], memberships: [{ organizationId: await id("a00"), role: "owner", branchIds: null }], driverId: null, customerId: null, mfaVerifiedAt: null };
    const before = (await ops.listActiveBanners(admin)).length;

    const riderTitle = `Banner riders ${tag}`;
    await expect(ops.sendAnnouncement(admin, { audience: "riders", cityId: ibadanId, title: riderTitle, body: "Fuel stations closed early.", push: false, banner: false }, "req")).rejects.toThrow(/both/);
    const r = await ops.sendAnnouncement(admin, { audience: "riders", cityId: ibadanId, title: riderTitle, body: "Fuel stations closed early.", push: false, banner: true }, "req");
    expect(r).toEqual({ reachable: 0, banner: true });
    expect(await got(await id("d1"), riderTitle)).toEqual([]); // banner only: no phone notification
    const everyoneTitle = `Banner all ${tag}`;
    await ops.sendAnnouncement(admin, { audience: "everyone", cityId: null, title: everyoneTitle, body: "Open on Boxing Day.", push: false, banner: true }, "req");
    const lagosTitle = `Banner Lagos riders ${tag}`;
    await ops.sendAnnouncement(admin, { audience: "riders", cityId: lagosId, title: lagosTitle, body: "Only for Lagos.", push: false, banner: true }, "req");

    const titles = async (who: Actor | null) => (await ops.bannersFor(who)).map((b) => b.title);
    expect(await titles(riderActor)).toEqual(expect.arrayContaining([riderTitle, everyoneTitle]));
    expect(await titles(riderActor)).not.toContain(lagosTitle); // another city
    expect(await titles(shopActor)).toContain(everyoneTitle);
    expect(await titles(shopActor)).not.toContain(riderTitle);
    // A customer with no saved address who ordered in Ibadan sees Ibadan customer banners.
    const customerTitle = `Banner Ibadan customers ${tag}`;
    await ops.sendAnnouncement(admin, { audience: "customers", cityId: ibadanId, title: customerTitle, body: "Shops close early today.", push: false, banner: true }, "req");
    const [c1] = await sql<{ id: string; address: string | null }[]>`select id, default_address_id as address from identity.customers where user_id = ${await id("c1")}`;
    await sql`update identity.customers set default_address_id = null where id = ${c1!.id}`;
    const customerActor: Actor = { userId: await id("c1"), platformRoles: [], memberships: [], driverId: null, customerId: c1!.id, mfaVerifiedAt: null };
    expect(await titles(customerActor)).toEqual(expect.arrayContaining([customerTitle, everyoneTitle]));
    expect(await titles(customerActor)).not.toContain(riderTitle);
    const newCustomer = (await sql<{ id: string }[]>`
      insert into auth.users (id, email, email_confirmed_at) values (gen_random_uuid(), ${`banner-new-${tag}@example.com`}, now()) returning id`)[0]!.id;
    const [nc] = await sql<{ id: string }[]>`insert into identity.customers (user_id) values (${newCustomer}) returning id`;
    expect(await titles({ ...customerActor, userId: newCustomer, customerId: nc!.id })).not.toContain(customerTitle); // never ordered in Ibadan
    if (c1!.address) await sql`update identity.customers set default_address_id = ${c1!.address} where id = ${c1!.id}`;
    expect(await titles(null)).toEqual(expect.arrayContaining([everyoneTitle])); // visitors see "everyone" banners for every city
    expect(await titles(null)).not.toContain(riderTitle);
    expect(await ops.bannersFor(admin)).toEqual([]); // staff see them in Admin instead

    const live = await ops.listActiveBanners(admin);
    expect(live.length).toBe(before + 4);
    const riderBanner = live.find((b) => b.title === riderTitle)!;
    await expect(ops.stopBanner(staff("ops_manager", [lagosId]), riderBanner.id, "req")).rejects.toThrow(); // not their city
    await ops.stopBanner(admin, riderBanner.id, "req");
    expect(await titles(riderActor)).not.toContain(riderTitle);
    await expect(ops.stopBanner(admin, riderBanner.id, "req")).rejects.toThrow(/already off/);
    const [audit] = await sql<{ n: number }[]>`select count(*)::int as n from platform.audit_log where action = 'announcement.banner_stopped' and resource_id = ${riderBanner.id}`;
    expect(audit!.n).toBe(1);

    // No more than 5 at once.
    for (let i = 0; (await ops.listActiveBanners(admin)).length < 5; i++) {
      await ops.sendAnnouncement(admin, { audience: "customers", cityId: null, title: `Filler ${i} ${tag}`, body: "Filler banner.", push: false, banner: true }, "req");
    }
    await expect(ops.sendAnnouncement(admin, { audience: "customers", cityId: null, title: `One too many ${tag}`, body: "Should fail.", push: false, banner: true }, "req")).rejects.toThrow(/Turn one off/);
    for (const b of await ops.listActiveBanners(admin)) await ops.stopBanner(admin, b.id, "req");
    expect(await ops.bannersFor(null)).toEqual([]);
  });
});
