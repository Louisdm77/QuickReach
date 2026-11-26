import { createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { AuthDeadlineError, makeAuthFetch, withinDeadline } from "./auth-fetch";

/** A login service that never answers (until the request is given up). */
const stalled: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
  });

describe("time limit on Supabase login calls", () => {
  it("gives up on a login service that doesn't answer, and logs it", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const started = Date.now();
    await expect(makeAuthFetch(200, stalled)("https://x.supabase.co/auth/v1/user?secret=1")).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2_000);
    const logged = String(errors.mock.calls[0]?.[0]);
    expect(logged).toContain("didn't answer in time");
    expect(logged).toContain('"path":"/auth/v1/user"');
    expect(logged).not.toContain("secret"); // never the query string
    errors.mockRestore();
  });

  it("passes normal answers through", async () => {
    const ok: typeof fetch = async () => new Response("{}", { status: 200 });
    expect((await makeAuthFetch(200, ok)("https://x.supabase.co/auth/v1/user")).status).toBe(200);
  });

  it("turns a stalled session check into a 'try again' error instead of a hang", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // A signed-in person whose session needs refreshing: the client must call the login service.
    const expired = {
      access_token: "a.b.c",
      refresh_token: "r",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) - 60,
      user: { id: "00000000-0000-0000-0000-000000000001", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
    };
    const client = () => {
      const store = new Map<string, string>([["sb-x-auth-token", JSON.stringify(expired)]]);
      return createClient("https://x.supabase.co", "anon-key", {
        global: { fetch: makeAuthFetch(300, stalled) },
        auth: {
          persistSession: true,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          storageKey: "sb-x-auth-token",
          storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
        },
      });
    };
    // On its own the library keeps retrying for about 30 seconds...
    const started = Date.now();
    const { error } = await client().auth.getClaims();
    expect(isAuthRetryableFetchError(error)).toBe(true);
    expect(Date.now() - started).toBeGreaterThan(10_000);
    // ...so the app's deadline stops waiting much sooner.
    const again = Date.now();
    await expect(withinDeadline(client().auth.getClaims(), 500, "test")).rejects.toBeInstanceOf(AuthDeadlineError);
    expect(Date.now() - again).toBeLessThan(1_500);
    vi.restoreAllMocks();
  }, 60_000);
});
