import "server-only";
import type { JSONValue } from "postgres";
import { db } from "../db";

/**
 * Small settings QuickReach keeps in the database (platform.settings), such as
 * the support phone number. Server only: the table has no read policies.
 */
export async function getSetting<T>(key: string): Promise<T | null> {
  const [row] = await db()<{ value: T }[]>`select value from platform.settings where key = ${key}`;
  return row ? row.value : null;
}

export async function putSetting(key: string, value: unknown, updatedBy: string | null): Promise<void> {
  const sql = db();
  await sql`
    insert into platform.settings (key, value, updated_by) values (${key}, ${sql.json(value as JSONValue)}, ${updatedBy})
    on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
}

/** Saves the value only if the key is not set yet, then returns whatever is stored. */
export async function putSettingOnce<T>(key: string, value: T): Promise<T> {
  const sql = db();
  await sql`insert into platform.settings (key, value) values (${key}, ${sql.json(value as JSONValue)}) on conflict (key) do nothing`;
  return (await getSetting<T>(key)) ?? value;
}

/**
 * For background jobs that should run at most once every `seconds`, whichever
 * server asks first: true for exactly one caller per interval. The last run's
 * time is kept in the settings table (one small atomic query).
 */
export async function claimInterval(key: string, seconds: number): Promise<boolean> {
  const rows = await db()`
    insert into platform.settings (key, value) values (${key}, to_jsonb(now()))
    on conflict (key) do update set value = to_jsonb(now()), updated_at = now()
      where (platform.settings.value #>> '{}')::timestamptz < now() - make_interval(secs => ${seconds})
    returning key`;
  return rows.length > 0;
}
