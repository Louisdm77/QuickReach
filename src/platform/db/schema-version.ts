import "server-only";
import { db } from "./client";

/**
 * The newest database migration this version of the app needs. A test keeps it
 * equal to the newest file in supabase/migrations, so the admin overview can
 * say plainly when the live database hasn't been updated yet.
 */
export const EXPECTED_MIGRATION = "20260930002200";

/** The newest migration applied to the database (Supabase records them), or null if unknown. */
export async function appliedMigration(): Promise<string | null> {
  try {
    const [row] = await db()<{ version: string | null }[]>`select max(version)::text as version from supabase_migrations.schema_migrations`;
    return row?.version ?? null;
  } catch {
    return null; // not a Supabase database (local tests)
  }
}
