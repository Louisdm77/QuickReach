import { NextResponse } from "next/server";
import { listShops } from "@/modules/catalog/server";
import { listCities } from "@/modules/geo/server";
import { pushPublicKey } from "@/modules/notifications/server";
import { shopRatings } from "@/modules/reviews/server";
import { db } from "@/platform/db";
import { getSetting } from "@/platform/settings";

export const dynamic = "force-dynamic";

async function timed<T>(ms: number, work: () => Promise<T>): Promise<{ ms: number; result: string }> {
  const started = Date.now();
  const outcome = await Promise.race([
    work().then(() => "ok", (error: unknown) => `error: ${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`),
    new Promise<string>((resolve) => setTimeout(() => resolve("TIMED OUT"), ms)),
  ]);
  return { ms: Date.now() - started, result: outcome };
}

/**
 * GET /api/diag: times the steps the customer home page takes, and lists what
 * the database connections are doing (query shapes only: values are never in
 * them). For finding out why pages hang. No personal data.
 */
export async function GET() {
  const sql = db();
  const cities = await timed(8000, () => listCities());
  const cityList = await listCities().catch(() => []);
  const city = cityList.find((c) => c.status === "pilot" || c.status === "live");
  const shops = await timed(8000, async () => (city ? listShops(city.id, null) : []));
  const shopIds = city ? (await listShops(city.id, null).catch(() => [])).map((s) => s.id) : [];
  const ratings = await timed(8000, () => shopRatings(shopIds));
  const push = await timed(8000, () => pushPublicKey());
  const connections = await Promise.race([
    sql<{ app: string; state: string | null; wait: string | null; seconds: number | null; tx_seconds: number | null; query: string }[]>`
      select coalesce(application_name, '') as app, state, concat_ws(':', wait_event_type, wait_event) as wait,
             round(extract(epoch from now() - query_start))::int as seconds,
             round(extract(epoch from now() - xact_start))::int as tx_seconds,
             left(regexp_replace(query, '\\s+', ' ', 'g'), 90) as query
      from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend'
      order by query_start nulls last limit 30`,
    new Promise<string>((resolve) => setTimeout(() => resolve("TIMED OUT"), 6000)),
  ]).catch((error: unknown) => `error: ${error instanceof Error ? error.message : "unknown"}`);
  const pageErrors = await getSetting<unknown[]>("debug.client_errors").catch(() => null);
  return NextResponse.json(
    { at: new Date().toISOString(), steps: { cities, shops, shopCount: shopIds.length, ratings, push }, connections, pageErrors },
    { headers: { "cache-control": "no-store" } },
  );
}
