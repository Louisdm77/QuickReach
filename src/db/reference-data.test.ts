import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildReferenceSql, REFERENCE_MIGRATION_FILE } from "./reference-data";

describe("reference data migration", () => {
  it("matches the TypeScript permission and state-machine definitions", () => {
    const committed = readFileSync(resolve(__dirname, "../..", REFERENCE_MIGRATION_FILE), "utf8");
    // If this fails: run `npm run db:generate-reference` and add a NEW migration
    // for already-deployed databases (never edit a migration that has shipped).
    expect(committed).toBe(buildReferenceSql());
  });
});
