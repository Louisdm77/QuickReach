import { beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("upload limits (database)", () => {
  let limit: typeof import("./upload-limit");
  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    limit = await import("./upload-limit");
  });

  it("allows normal uploads and stops one account requesting too many upload links", async () => {
    const userId = crypto.randomUUID();
    for (let i = 0; i < limit.UPLOADS_PER_WINDOW; i++) expect(await limit.uploadLimitMessage(userId)).toBeNull();
    expect(await limit.uploadLimitMessage(userId)).toMatch(/Please wait \d+ minutes? and try again/);
    expect(await limit.uploadLimitMessage(crypto.randomUUID())).toBeNull(); // someone else is unaffected
  });
});
