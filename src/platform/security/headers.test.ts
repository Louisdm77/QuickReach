import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy, newNonce, STATIC_SECURITY_HEADERS } from "./headers";

describe("security headers", () => {
  it("builds a strict nonce-based CSP for production", () => {
    const csp = buildContentSecurityPolicy({ nonce: "abc", isDev: false, supabaseUrl: "https://xyz.supabase.co" });
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("connect-src 'self' https://xyz.supabase.co wss://xyz.supabase.co");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("allows secure LiveKit signaling endpoints in connect-src", () => {
    const csp = buildContentSecurityPolicy({ nonce: "abc", isDev: false, livekitUrl: "wss://example.livekit.cloud" });
    expect(csp).toContain("connect-src 'self' wss://example.livekit.cloud https://example.livekit.cloud");
  });

  it("only relaxes eval in development", () => {
    expect(buildContentSecurityPolicy({ nonce: "n", isDev: true })).toContain("'unsafe-eval'");
  });

  it("generates unpredictable nonces", () => {
    const nonces = new Set(Array.from({ length: 100 }, () => newNonce()));
    expect(nonces.size).toBe(100);
  });

  it("sends HSTS and anti-framing headers", () => {
    const keys = STATIC_SECURITY_HEADERS.map((h) => h.key);
    expect(keys).toEqual(expect.arrayContaining(["Strict-Transport-Security", "X-Frame-Options", "X-Content-Type-Options"]));
  });
});
