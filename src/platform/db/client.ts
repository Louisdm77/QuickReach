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
    // Start a new pool, but never end the old one here. Other requests on this
    // instance (Fluid compute runs several at once) may still be using it, and
    // ending it destroyed their queries (CONNECTION_ENDED / CONNECTION_DESTROYED).
    // The old pool's connections close themselves once idle (idle_timeout).
    client = undefined;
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

/** Longest the per-request account lookups may wait for the database. */
export const DB_DEADLINE_MS = 8_000;
const DB_SLOW_MS = 2_000;

export class DbDeadlineError extends Error {
  override name = "DbDeadlineError";
}

/**
 * Waits for `work` at most `ms`. On time out, `onTimeout` runs and the promise
 * rejects; a late result or failure of `work` is observed so it is not
 * reported as unhandled.
 */
export async function raceDeadline<T>(work: PromiseLike<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = Promise.resolve(work);
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new DbDeadlineError(`database did not answer within ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([settled, deadline]);
  } finally {
    clearTimeout(timer);
    settled.catch(() => undefined);
  }
}

/**
 * Runs database work with a time limit. Postgres limits how long a query RUNS,
 * but not a wait on a connection that has silently stopped answering, which
 * otherwise lasts until the platform kills the request (300 s). If the limit
 * passes, this pool is set aside so the next request starts a fresh one, and
 * the caller gets a "try again" error instead of a frozen page.
 */
export async function withDbDeadline<T>(what: string, run: (sql: Sql) => PromiseLike<T>, ms: number = DB_DEADLINE_MS): Promise<T> {
  const pool = db();
  const started = Date.now();
  try {
    return await raceDeadline(run(pool), ms, () => {
      if (client === pool) client = undefined;
      logger.error({ module: "db", what, ms }, "database did not answer in time; starting a fresh connection pool");
    });
  } finally {
    const took = Date.now() - started;
    if (took > DB_SLOW_MS && took < ms) logger.warn({ module: "db", what, ms: took }, "slow database answer");
  }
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
