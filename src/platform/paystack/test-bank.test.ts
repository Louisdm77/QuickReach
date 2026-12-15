import { afterEach, describe, expect, it, vi } from "vitest";

/** Paystack's test bank is offered with test keys only, never with live keys. */
const BANKS = [{ name: "Access Bank", code: "044", active: true }];
const fakeFetch = vi.fn(async () => new Response(JSON.stringify({ status: true, message: "ok", data: BANKS }), { status: 200 }));

async function banksWith(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.stubGlobal("fetch", fakeFetch);
  const paystack = await import("./index");
  return { banks: await paystack.listBanks(), testMode: paystack.paystackTestMode() };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Paystack test bank", () => {
  it("is offered first while the app uses test keys", async () => {
    const { banks, testMode } = await banksWith({ APP_ENV: "staging", PAYSTACK_SECRET_KEY: "sk_test_abc", PAYSTACK_PUBLIC_KEY: "pk_test_abc" });
    expect(testMode).toBe(true);
    expect(banks.map((b) => b.code)).toEqual(["001", "044"]);
  });

  it("is never offered with live keys", async () => {
    const { banks, testMode } = await banksWith({ APP_ENV: "production", APP_URL: "https://example.com", PAYSTACK_SECRET_KEY: "sk_live_abc", PAYSTACK_PUBLIC_KEY: "pk_live_abc" });
    expect(testMode).toBe(false);
    expect(banks.map((b) => b.code)).toEqual(["044"]);
  });
});
