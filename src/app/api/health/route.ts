import { NextResponse } from "next/server";
import { appliedMigration, db, EXPECTED_MIGRATION } from "@/platform/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/health: is the app able to use its database right now? Plain
 * numbers only (no names, queries or data), so it is safe to open without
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
    details = { connections: activity, migration: { applied: await within(6000, appliedMigration()).catch(() => null), expected: EXPECTED_MIGRATION } };
  }
  return NextResponse.json(
    { database: ping, tookMs: Date.now() - started, ...details, at: new Date().toISOString() },
    { status: ping === "ok" ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
