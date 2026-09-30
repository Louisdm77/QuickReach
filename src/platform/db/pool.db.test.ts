import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * After a pause (a frozen serverless instance), the next caller gets a fresh
 * pool, while work already running on the old one still finishes.
 * Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("database pool after a pause", () => {
  afterEach(() => vi.restoreAllMocks());
  beforeAll(() => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
  });

  it("starts a fresh pool after the instance was idle, letting running work finish", async () => {
    const { db, withTransaction } = await import("./index");
    const first = db();
    await first`select 1`;
    expect(db()).toBe(first); // used just now: same pool

    // A transaction on the old pool that is still running when the switch happens.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const running = withTransaction({ actorId: null, actorType: "system", requestId: null }, async (tx) => {
      await gate;
      const [row] = await tx<{ n: number }[]>`select 2 as n`;
      return row!.n;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    const later = Date.now() + 25_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    const fresh = db();
    expect(fresh).not.toBe(first);
    const [row] = await fresh<{ n: number }[]>`select 3 as n`;
    expect(row!.n).toBe(3);

    release();
    await expect(running).resolves.toBe(2);
  });
});
