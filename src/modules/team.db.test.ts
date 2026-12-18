import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/** Admin "Team": adding and removing admin roles. Skipped without TEST_DATABASE_URL. */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("admin team (database)", () => {
  let ops: typeof import("@/modules/operations/server");
  let sql: import("@/platform/db").Sql;
  const tag = crypto.randomUUID().slice(0, 8);
  let boss: Actor;
  const emailOf = (name: string) => `team-${name}-${tag}@example.com`;
  const makeAccount = async (name: string) => {
    const id = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
              values (${id}, ${emailOf(name)}, now(), ${sql.json({ display_name: `Team ${name} ${tag}` })})`;
    return id;
  };
  const liveGrants = (userId: string) =>
    sql<{ id: string; role_code: string; city_id: string | null }[]>`select id, role_code, city_id from identity.platform_role_grants where user_id = ${userId} and revoked_at is null`;

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    ops = await import("@/modules/operations/server");
    sql = (await import("@/platform/db")).db();
    const bossId = await makeAccount("boss");
    await sql`insert into identity.platform_role_grants (user_id, role_code) values (${bossId}, 'super_admin')`;
    boss = { userId: bossId, platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };
  });

  it("adds an existing account to the team, for all cities or one, and records who did it", async () => {
    const agent = await makeAccount("agent");
    const [city] = await sql<{ id: string }[]>`select id from geo.cities limit 1`;
    expect(await ops.addStaffRole(boss, { email: ` ${emailOf("agent").toUpperCase()} `, role: "ops_agent", cityId: null, reason: "New ops hire" }, "req")).toBe("added");
    expect(await ops.addStaffRole(boss, { email: emailOf("agent"), role: "support_agent", cityId: city!.id, reason: "Covers support too" }, "req")).toBe("added");
    expect((await liveGrants(agent)).map((g) => g.role_code).sort()).toEqual(["ops_agent", "support_agent"]);
    await expect(ops.addStaffRole(boss, { email: emailOf("agent"), role: "ops_agent", cityId: null, reason: "Again" }, "req")).rejects.toThrow(/already have/);
    const member = (await ops.listTeam(boss)).find((p) => p.userId === agent);
    expect(member?.grants).toHaveLength(2);
    expect(member?.grants.find((g) => g.role === "support_agent")?.cityId).toBe(city!.id);
    const [audit] = await sql<{ actor_id: string; reason: string }[]>`
      select actor_id, reason from platform.audit_log where action = 'staff.role_granted' and resource_id = ${agent} order by occurred_at limit 1`;
    expect(audit).toMatchObject({ actor_id: boss.userId, reason: "New ops hire" });
  });

  it("refuses bad requests: unknown email, no reason, bad role, super admin for one city, rider/business accounts", async () => {
    const [city] = await sql<{ id: string }[]>`select id from geo.cities limit 1`;
    await expect(ops.addStaffRole(boss, { email: `nobody-${tag}@example.com`, role: "ops_agent", cityId: null, reason: "New hire" }, "req")).rejects.toThrow(/sign up/);
    await makeAccount("plain");
    await expect(ops.addStaffRole(boss, { email: emailOf("plain"), role: "ops_agent", cityId: null, reason: "" }, "req")).rejects.toThrow(/reason/);
    await expect(ops.addStaffRole(boss, { email: emailOf("plain"), role: "owner", cityId: null, reason: "New hire" }, "req")).rejects.toThrow(/role/);
    await expect(ops.addStaffRole(boss, { email: emailOf("plain"), role: "super_admin", cityId: city!.id, reason: "New hire" }, "req")).rejects.toThrow(/every city/);
    const rider = await makeAccount("rider");
    await sql`insert into fleet.drivers (user_id, home_city_id) values (${rider}, ${city!.id})`;
    await expect(ops.addStaffRole(boss, { email: emailOf("rider"), role: "ops_agent", cityId: null, reason: "New hire" }, "req")).rejects.toThrow(/rider account/);
  });

  it("is for super admins only, with a fresh authenticator code", async () => {
    await makeAccount("try");
    const manager: Actor = { ...boss, userId: crypto.randomUUID(), platformRoles: [{ role: "ops_manager", cityIds: null }] };
    await expect(ops.listTeam(manager)).rejects.toThrow();
    await expect(ops.addStaffRole(manager, { email: emailOf("try"), role: "super_admin", cityId: null, reason: "Promote me" }, "req")).rejects.toThrow();
    await expect(ops.addStaffRole({ ...boss, mfaVerifiedAt: new Date(Date.now() - 60 * 60_000) }, { email: emailOf("try"), role: "ops_agent", cityId: null, reason: "New hire" }, "req")).rejects.toThrow(/authenticator/);
  });

  it("removes a role with a reason, can give it back, never your own and never the last super admin", async () => {
    const leaver = await makeAccount("leaver");
    await ops.addStaffRole(boss, { email: emailOf("leaver"), role: "finance_admin", cityId: null, reason: "Finance hire" }, "req");
    const [grant] = await liveGrants(leaver);
    await expect(ops.removeStaffRole(boss, grant!.id, "", "req")).rejects.toThrow(/reason/);
    await ops.removeStaffRole(boss, grant!.id, "Left the company", "req");
    expect(await liveGrants(leaver)).toHaveLength(0);
    await expect(ops.removeStaffRole(boss, grant!.id, "Left the company", "req")).rejects.toThrow(/already removed/);
    const [audit] = await sql<{ reason: string }[]>`select reason from platform.audit_log where action = 'staff.role_revoked' and resource_id = ${leaver}`;
    expect(audit?.reason).toBe("Left the company");
    expect(await ops.addStaffRole(boss, { email: emailOf("leaver"), role: "finance_admin", cityId: null, reason: "Came back" }, "req")).toBe("restored");

    const [own] = await liveGrants(boss.userId);
    await expect(ops.removeStaffRole(boss, own!.id, "Stepping down", "req")).rejects.toThrow(/your own/);
    // With every other super admin removed, the last one can't be removed by anyone.
    const deputy = await makeAccount("deputy");
    await ops.addStaffRole(boss, { email: emailOf("deputy"), role: "super_admin", cityId: null, reason: "Second super admin" }, "req");
    const deputyActor: Actor = { ...boss, userId: deputy };
    await sql`update identity.platform_role_grants set revoked_at = now()
              where role_code = 'super_admin' and city_id is null and revoked_at is null and user_id not in (${boss.userId}, ${deputy})`;
    const [deputyGrant] = await liveGrants(deputy);
    await ops.removeStaffRole(deputyActor, own!.id, "Handing over", "req"); // the deputy remains
    await expect(ops.removeStaffRole(boss, deputyGrant!.id, "Removing by mistake", "req")).rejects.toThrow(/last super admin/);
  });
});
