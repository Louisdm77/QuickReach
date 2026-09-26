import "server-only";
import postgres from "postgres";
import { coreEnv } from "../config/env";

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
export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;

let client: Sql | undefined;

export function db(): Sql {
  if (!client) {
    const url = coreEnv().DATABASE_URL;
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    client = postgres(url, {
      prepare: false,
      max: 5,
      idle_timeout: 20,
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
