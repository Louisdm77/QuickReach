import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("expected database version", () => {
  it("matches the newest migration file", async () => {
    const { EXPECTED_MIGRATION } = await import("./schema-version");
    const newest = readdirSync(join(process.cwd(), "supabase/migrations"))
      .filter((f) => /^\d{14}_.+\.sql$/.test(f))
      .sort()
      .at(-1)!;
    expect(EXPECTED_MIGRATION).toBe(newest.slice(0, 14));
  });
});
