import "server-only";
import postgres from "postgres";
import { coreEnv } from "../config/env";
import { logger } from "../logging";

/**
 * Server-side Postgres access.
 *
 * Domain services use this connection for reads and writes. It connects as a
 * privileged role and bypasses RLS, so EVERY service must call authorize()
 * before touching data (RLS is the second line of defence, not the first).
 *
 * Connection string: the Supabase transaction pooler (port 6543), which suits
 * serverless functions. Prepared statements are disabled because the
 * transaction pooler does not support them.
 */
// Registers bigint (money in minor units) as a value the query builder accepts and returns.
export type Sql = postgres.Sql<{ bigint: bigint }>;
export type Tx = postgres.TransactionSql<{ bigint: bigint }>;

let client: Sql | undefined;
let lastUsed = 0;

/**
 * Vercel can pause a serverless instance between requests. A database socket
 * may be closed while paused, but remain in the postgres.js pool. Avoid
 * reusing a pool after an idle pause so the next request establishes fresh
 * connections instead of hanging on a dead socket.
 */
export const REUSE_WITHIN_MS = 4_000;

/** Whether a pool last used at `last` may be reused at `now`. */
export function stillFresh(last: number, now: number, withinMs = REUSE_WITHIN_MS): boolean {
  return last > 0 && now - last <= withinMs;
}

/**
 * Supabase's pooler serves both modes on one host: port 5432 = session mode
 * (a hard cap of ~15 clients, unsuitable for serverless functions), port 6543 =
 * transaction mode (built for serverless). A session-mode URL pasted by mistake
 * would exhaust connections under load, so it is switched to transaction mode.
 */
export function toServerlessPoolerUrl(raw: string): { url: string; switched: boolean } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { url: raw, switched: false };
  }
  if (parsed.hostname.endsWith(".pooler.supabase.com") && (parsed.port === "5432" || parsed.port === "")) {
    parsed.port = "6543";
    return { url: parsed.toString(), switched: true };
  }
  return { url: raw, switched: false };
}

export function db(): Sql {
  const now = Date.now();
  if (client && !stillFresh(lastUsed, now)) {
    // Allow in-flight work to finish before closing the old pool.
    const old = client;
    client = undefined;
    void old.end({ timeout: 30 }).catch(() => undefined);
  }
  lastUsed = now;
  if (!client) {
    const { url, switched } = toServerlessPoolerUrl(coreEnv().DATABASE_URL);
    if (switched) {
      logger.warn({ module: "db" }, "DATABASE_URL uses the Supabase session pooler (5432); using the transaction pooler (6543) instead");
    }
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    client = postgres(url, {
      prepare: false,
      // Each serverless instance keeps few connections; the pooler multiplexes them.
      max: 3,
      idle_timeout: 10,
      max_lifetime: 60 * 10,
      connect_timeout: 10,
      ssl: local ? false : "require",
      // bigint columns (money) come back as JS bigint, never as lossy numbers.
      types: { bigint: postgres.BigInt },
      transform: { undefined: null },
      connection: { application_name: "quickreach-web" },
    });
  }
  return client;
}

export type ActorContext = {
  actorId: string | null;
  actorType: "user" | "driver" | "api_key" | "system" | "webhook";
  requestId: string | null;
};

/**
 * Run work in a transaction with the actor stamped into transaction-local
 * settings. Database triggers read these to record who changed what in every
 * status history and audit row.
 */
export async function withTransaction<T>(ctx: ActorContext, work: (tx: Tx) => Promise<T>): Promise<T> {
  const result = await db().begin(async (tx) => {
    await tx`
      select
        set_config('app.actor_id', ${ctx.actorId ?? ""}, true),
        set_config('app.actor_type', ${ctx.actorType}, true),
        set_config('app.request_id', ${ctx.requestId ?? ""}, true)
    `;
    return work(tx);
  });
  return result as T;
}
