import { beforeAll, describe, expect, it, vi } from "vitest";

/** Background jobs run at most once per interval, whichever server asks first. Skipped without TEST_DATABASE_URL. */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("claimInterval (database)", () => {
  beforeAll(() => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
  });

  it("lets one caller through per interval", async () => {
    const { claimInterval } = await import("./index");
    const { db } = await import("../db");
    const key = `test.claim_${Date.now()}`;
    const results = await Promise.all([claimInterval(key, 300), claimInterval(key, 300), claimInterval(key, 300)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await claimInterval(key, 300)).toBe(false);
    await db()`update platform.settings set value = to_jsonb(now() - interval '10 minutes') where key = ${key}`;
    expect(await claimInterval(key, 300)).toBe(true);
    await db()`delete from platform.settings where key = ${key}`;
  });
});
