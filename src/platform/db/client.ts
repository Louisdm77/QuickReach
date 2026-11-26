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
 * Connections unused for longer than this are not trusted again: the next use
 * opens fresh ones. Vercel pauses the app between requests, and a connection
 * can die while it is paused; postgres.js has no query timeout, so a query sent
 * down a dead connection waited until Vercel's limit while the database sat
 * "active", waiting for the rest of it (ClientRead). That froze every page
 * on 29 Sept to 1 Oct and 25 and 26 Nov 2026. Supabase describes the problem:
 * supabase.com/kb/troubleshooting/troubleshooting-connect_timeout-or-hanging-queries-in-vercel-serverless-functions-775f92
 */
export const REUSE_WITHIN_MS = 4_000;

/** Whether connections last used at `last` may be used again at `now`. */
export function stillFresh(last: number, now: number, withinMs: number = REUSE_WITHIN_MS): boolean {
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
    // Let queries still running on the old connections finish, then close them.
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
 * Time limits for every transaction, so one stuck request can never freeze the
 * whole app (as happened on 29 Sept to 1 Oct and 25 Nov 2026: every page hung
 * until Vercel gave up after 5 minutes). Waiting for another transaction's lock
 * fails after LOCK_WAIT; a statement running longer than STATEMENT is cancelled;
 * a transaction left open and idle (its server stuck or frozen) is ended by
 * the database after IDLE, which releases its locks for everyone else. Each
 * failure is an ordinary error for that one request.
 */
export const TRANSACTION_LIMITS = { LOCK_WAIT: "5s", STATEMENT: "15s", IDLE: "20s" } as const;

/**
 * Run work in a transaction with the actor stamped into transaction-local
 * settings. Database triggers read these to record who changed what in every
 * status history and audit row.
 */
export async function withTransaction<T>(ctx: ActorContext, work: (tx: Tx) => Promise<T>): Promise<T> {
  const result = await db().begin(async (tx) => {
    await tx`
      select
        set_config('lock_timeout', ${TRANSACTION_LIMITS.LOCK_WAIT}, true),
        set_config('statement_timeout', ${TRANSACTION_LIMITS.STATEMENT}, true),
        set_config('idle_in_transaction_session_timeout', ${TRANSACTION_LIMITS.IDLE}, true),
        set_config('app.actor_id', ${ctx.actorId ?? ""}, true),
        set_config('app.actor_type', ${ctx.actorType}, true),
        set_config('app.request_id', ${ctx.requestId ?? ""}, true)
    `;
    return work(tx);
  });
  return result as T;
}
