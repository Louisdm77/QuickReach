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
});
