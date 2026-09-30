import { NextResponse } from "next/server";
import { supabaseConnection } from "@/platform/config/connection";
import { appliedMigration, db, EXPECTED_MIGRATION } from "@/platform/db";
import { getSetting } from "@/platform/settings";

export const dynamic = "force-dynamic";

/**
 * GET /api/health: is the app able to use its database right now? Plain
 * numbers and cleaned-up error messages only (no names, queries or data), so it is safe to open without
 * signing in and to send to support when something is stuck.
 */
function within<T>(ms: number, work: Promise<T>): Promise<T | "timeout"> {
  return Promise.race([work, new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), ms))]);
}

export async function GET() {
  const started = Date.now();
  const sql = db();
  const ping = await within(6000, sql`select 1 as ok`.then(() => "ok" as const)).catch(() => "error" as const);
  let details: Record<string, unknown> = {};
  if (ping === "ok") {
    const [activity] = await within(
      6000,
      sql<{ total: number; active: number; idle_in_transaction: number; stuck_transactions: number; waiting_on_locks: number }[]>`
        select count(*)::int as total,
               count(*) filter (where state = 'active')::int as active,
               count(*) filter (where state like 'idle in transaction%')::int as idle_in_transaction,
               count(*) filter (where state like 'idle in transaction%' and now() - state_change > interval '1 minute')::int as stuck_transactions,
               count(*) filter (where wait_event_type = 'Lock')::int as waiting_on_locks
        from pg_stat_activity where datname = current_database()`,
    )
      .then((r) => (r === "timeout" ? [{ timeout: true }] : r))
      .catch(() => [{ error: true }]);
    // The last errors phones reported from the error screen (cleaned: no names, ids or numbers).
    const pageErrors = await within(4000, getSetting<unknown[]>("debug.client_errors")).catch(() => null);
    details = {
      connections: activity,
      migration: { applied: await within(6000, appliedMigration()).catch(() => null), expected: EXPECTED_MIGRATION },
      pageErrors: Array.isArray(pageErrors) ? pageErrors.slice(0, 8) : [],
    };
  }
  // The sign-in service (Supabase Auth): every signed-in page checks it.
  const { url, anonKey } = supabaseConnection();
  const authStarted = Date.now();
  const auth = url && anonKey
    ? await within(
        6000,
        fetch(`${url}/auth/v1/health`, { headers: { apikey: anonKey }, cache: "no-store", signal: AbortSignal.timeout(6000) }).then((r) => (r.ok ? ("ok" as const) : (`http ${r.status}` as const))),
      ).catch(() => "error" as const)
    : "not set up";
  return NextResponse.json(
    { database: ping, signIn: auth, signInMs: Date.now() - authStarted, tookMs: Date.now() - started, ...details, at: new Date().toISOString() },
    { status: ping === "ok" ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
