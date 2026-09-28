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
