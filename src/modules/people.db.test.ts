import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/** Admin "People": search, account types, and audited downloads. Skipped without TEST_DATABASE_URL. */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("people list (database)", () => {
  let ops: typeof import("@/modules/operations/server");
  let sql: import("@/platform/db").Sql;
  const tag = crypto.randomUUID().slice(0, 8);
  const phone = `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  let customerId = "";
  let staff: Actor;

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    ops = await import("@/modules/operations/server");
    sql = (await import("@/platform/db")).db();
    customerId = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
              values (${customerId}, ${`people-${tag}@example.com`}, now(), ${sql.json({ display_name: `Peoplefind ${tag}` })})`;
    await sql`update identity.users set phone_e164 = ${phone} where id = ${customerId}`;
    const orders = await import("@/modules/orders/server");
    await orders.becomeCustomer(customerId, "req");
    const none = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
              values (${none}, ${`people-none-${tag}@example.com`}, now(), ${sql.json({ display_name: `Peoplefind ${tag} Newbie` })})`;
    staff = { userId: crypto.randomUUID(), platformRoles: [{ role: "ops_agent", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${staff.userId}, ${`people-staff-${tag}@example.com`}, now())`;
  });

  it("finds people by name, email or phone and shows their account type", async () => {
    const byName = await ops.listPeople(staff, { q: `peoplefind ${tag}` });
    expect(byName.people.map((p) => p.role).sort()).toEqual(["customer", "none"]);
    const byPhone = await ops.listPeople(staff, { q: `0${phone.slice(4, 7)} ${phone.slice(7, 10)} ${phone.slice(10)}` });
    expect(byPhone.people.map((p) => p.id)).toEqual([customerId]);
    const byEmail = await ops.listPeople(staff, { q: `people-${tag}@` });
    expect(byEmail.people[0]).toMatchObject({ id: customerId, role: "customer", orders: 0, sends: 0, email: `people-${tag}@example.com` });
    const onlyCustomers = await ops.listPeople(staff, { q: tag, role: "customer" });
    expect(onlyCustomers.total).toBe(1);
    expect(await ops.listPeople(staff, { q: "100%_\\" }).then((r) => r.total)).toBe(0); // wildcards are taken literally
    const counts = await ops.countPeople(staff);
    expect(counts.customer).toBeGreaterThan(0);
  });

  it("is for staff only, and records every download", async () => {
    const outsider: Actor = { userId: customerId, platformRoles: [], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: null };
    await expect(ops.listPeople(outsider, {})).rejects.toThrow();
    await expect(ops.exportPeople(outsider, {}, "req")).rejects.toThrow();
    const rows = await ops.exportPeople(staff, { q: `peoplefind ${tag}` }, "req");
    expect(rows).toHaveLength(2);
    const [audit] = await sql<{ after_state: { count: number } }[]>`
      select after_state from platform.audit_log where action = 'people.exported' and actor_id = ${staff.userId} order by occurred_at desc limit 1`;
    expect(audit?.after_state.count).toBe(2);
  });

  it("runs the tidy-up jobs at most once every few minutes", async () => {
    await sql`delete from platform.settings where key = 'housekeeping.last_run'`;
    expect((await ops.runHousekeeping("req")).ran).toBe(true);
    expect((await ops.runHousekeeping("req")).ran).toBe(false);
    await sql`update platform.settings set value = to_jsonb(now() - interval '10 minutes') where key = 'housekeeping.last_run'`;
    expect((await ops.runHousekeeping("req")).ran).toBe(true);
  });
});
