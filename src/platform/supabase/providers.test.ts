import { afterEach, describe, expect, it, vi } from "vitest";

describe("enabledOAuthProviders", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const setup = () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/x");
  };

  it("lists only the supported providers that Supabase has switched on", async () => {
    setup();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ external: { google: true, apple: false, github: true } }))));
    const { enabledOAuthProviders } = await import("./providers");
    expect(await enabledOAuthProviders()).toEqual(["google"]);
  });

  it("shows no buttons if Supabase can't be reached", async () => {
    setup();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const { enabledOAuthProviders } = await import("./providers");
    expect(await enabledOAuthProviders()).toEqual([]);
  });
});
