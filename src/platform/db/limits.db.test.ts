import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The transaction time limits that stop one stuck request freezing the app.
 * Against a real database; skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("transaction time limits (database)", () => {
  let platform: typeof import("@/platform/db");
  let other: import("postgres").Sql;

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    platform = await import("@/platform/db");
    const postgres = (await import("postgres")).default;
    other = postgres(url ?? "", { max: 1 });
    await other`create table if not exists public.limits_probe (id int primary key, n int not null)`;
    await other`insert into public.limits_probe values (1, 0) on conflict (id) do nothing`;
  });

  const ctx = { actorId: null, actorType: "system" as const, requestId: "req_limits" };

  it("opens fresh connections after an idle pause, letting work on the old ones finish", async () => {
    const first = platform.db();
    expect(platform.db()).toBe(first); // used moments ago: reused
    const slow = first`select pg_sleep(0.3), 1 as n`.execute(); // still running on the old connections
    const realNow = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + platform.REUSE_WITHIN_MS + 1_000);
    const second = platform.db();
    vi.mocked(Date.now).mockRestore();
    expect(second).not.toBe(first);
    expect((await slow)[0]?.n).toBe(1);
    expect((await second`select 2 as n`)[0]?.n).toBe(2);
    await expect(first`select 1`).rejects.toThrow(); // the old ones are closed for new work
  });

  it("sets the limits inside every transaction", async () => {
    const seen = await platform.withTransaction(ctx, async (tx) => {
      const [row] = await tx<{ lock: string; statement: string; idle: string }[]>`
        select current_setting('lock_timeout') as lock, current_setting('statement_timeout') as statement,
               current_setting('idle_in_transaction_session_timeout') as idle`;
      return row;
    });
    expect(seen).toEqual({ lock: "5s", statement: "15s", idle: "20s" });
  });

  it("gives up waiting for a lock after a few seconds instead of hanging", async () => {
    const started = Date.now();
    await other.begin(async (holder) => {
      await holder`select n from public.limits_probe where id = 1 for update`; // someone else holds the row
      await expect(platform.withTransaction(ctx, (tx) => tx`update public.limits_probe set n = n + 1 where id = 1`)).rejects.toThrow(/lock timeout/);
    });
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 15_000);

  it("ends a transaction left open and idle, releasing its locks", async () => {
    // A stuck request: its transaction holds a lock and then never says anything again.
    const stuck = platform.withTransaction(ctx, async (tx) => {
      await tx`select n from public.limits_probe where id = 1 for update`;
      await tx`select set_config('idle_in_transaction_session_timeout', '1s', true)`; // 1 s here, so the test is quick
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      await tx`select 1`;
    });
    await expect(stuck).rejects.toThrow();
    // Its lock is gone: others can change the row at once.
    await other`set lock_timeout = '1s'`;
    await other`update public.limits_probe set n = n + 1 where id = 1`;
  }, 15_000);
});
