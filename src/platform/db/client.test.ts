import { describe, expect, it } from "vitest";
import { toServerlessPoolerUrl } from "./client";

describe("Supabase pooler URL", () => {
  it("switches a session-mode pooler URL to transaction mode", () => {
    const r = toServerlessPoolerUrl("postgresql://postgres.abc:pa55word@aws-1-eu-west-1.pooler.supabase.com:5432/postgres");
    expect(r.switched).toBe(true);
    expect(r.url).toBe("postgresql://postgres.abc:pa55word@aws-1-eu-west-1.pooler.supabase.com:6543/postgres");
  });

  it("leaves transaction-mode and non-Supabase URLs alone", () => {
    const tx = "postgresql://postgres.abc:pw@aws-1-eu-west-1.pooler.supabase.com:6543/postgres";
    expect(toServerlessPoolerUrl(tx)).toEqual({ url: tx, switched: false });
    const local = "postgresql://postgres@localhost:54322/quickreach_test";
    expect(toServerlessPoolerUrl(local)).toEqual({ url: local, switched: false });
    expect(toServerlessPoolerUrl("not a url")).toEqual({ url: "not a url", switched: false });
  });
});

describe("fresh connections after an idle pause", () => {
  it("reuses connections only if they were used within the last few seconds", async () => {
    const { stillFresh, REUSE_WITHIN_MS } = await import("./client");
    expect(stillFresh(1_000, 1_000 + REUSE_WITHIN_MS)).toBe(true);
    expect(stillFresh(1_000, 1_000 + REUSE_WITHIN_MS + 1)).toBe(false);
    expect(stillFresh(0, 5)).toBe(false); // never used
  });
});
