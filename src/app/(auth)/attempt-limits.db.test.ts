import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const requestHeaders = vi.hoisted(() => ({ value: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => requestHeaders.value }));

describe.skipIf(!url)("sign-in attempt limits (database)", () => {
  let limits: typeof import("./attempt-limits");
  let subjectIdFor: typeof import("@/platform/rate-limit/limiter").subjectIdFor;
  let sql: import("@/platform/db").Sql;
  const run = Date.now().toString(36);
  const from = (address: string) => {
    requestHeaders.value = new Headers({ "x-vercel-forwarded-for": address });
  };

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    limits = await import("./attempt-limits");
    subjectIdFor = (await import("@/platform/rate-limit/limiter")).subjectIdFor;
    sql = (await import("@/platform/db")).db();
  });
  afterAll(() => vi.unstubAllEnvs());

  it("stops repeated sign-in attempts for one email, from any address", async () => {
    const email = `target-${run}@example.com`;
    for (let i = 0; i < limits.ATTEMPT_LIMITS.signInPerEmail; i++) {
      from(`10.0.${i}.1`);
      expect(await limits.limitSignIn(email)).toBeNull();
    }
    from("10.9.9.9");
    expect(await limits.limitSignIn(email)).toMatch(/Too many attempts\. Please wait \d+ minutes? and try again\./);
    expect(await limits.limitSignIn(email.toUpperCase())).not.toBeNull(); // same address in capitals: same counter
    expect(await limits.limitSignIn(`someone-else-${run}@example.com`)).toBeNull(); // other people are unaffected
  });

  it("stops one address trying many accounts, but allows plenty for shared mobile addresses", async () => {
    const address = `10.1.${run.length}.${Math.floor(Math.random() * 200)}`;
    from(address);
    for (let i = 0; i < limits.ATTEMPT_LIMITS.signInPerAddress; i++) expect(await limits.limitSignIn(`p${i}-${run}@example.com`)).toBeNull();
    expect(await limits.limitSignIn(`one-more-${run}@example.com`)).not.toBeNull();
    from(`10.2.0.${Math.floor(Math.random() * 200)}`);
    expect(await limits.limitSignIn(`one-more-${run}@example.com`)).toBeNull();
  });

  it("limits password-reset emails and two-step codes", async () => {
    from(`10.3.0.${Math.floor(Math.random() * 200)}`);
    const email = `reset-${run}@example.com`;
    for (let i = 0; i < limits.ATTEMPT_LIMITS.resetPerEmail; i++) expect(await limits.limitPasswordReset(email)).toBeNull();
    expect(await limits.limitPasswordReset(email)).not.toBeNull();
    const userId = crypto.randomUUID();
    for (let i = 0; i < limits.ATTEMPT_LIMITS.mfaPerAccount; i++) expect(await limits.limitMfa(userId)).toBeNull();
    expect(await limits.limitMfa(userId)).not.toBeNull();
  });

  it("never stores the email or address itself", async () => {
    const email = `private-${run}@example.com`;
    from("10.4.0.1");
    await limits.limitSignIn(email);
    const rows = await sql<{ subject_id: string }[]>`select subject_id::text from platform.rate_limit_buckets where scope like 'auth.%'`;
    expect(rows.map((r) => r.subject_id)).toContain(subjectIdFor("email", email));
    expect(JSON.stringify(rows)).not.toContain("private-");
  });
});
