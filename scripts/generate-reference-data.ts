import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildReferenceSql, REFERENCE_MIGRATION_FILE } from "../src/db/reference-data";

const target = resolve(import.meta.dirname, "..", REFERENCE_MIGRATION_FILE);
writeFileSync(target, buildReferenceSql());
console.warn(`wrote ${REFERENCE_MIGRATION_FILE}`);
