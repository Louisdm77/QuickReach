import "server-only";
import { db } from "@/platform/db";

/**
 * In-app notifications (the bell): every alert also sent as a phone
 * notification is kept here, so people see it even with phone alerts off.
 */
export type InboxItem = { id: string; title: string; body: string; url: string; createdAt: Date; read: boolean };

/** Older notifications are not shown (they stay in the database for history). */
const KEEP_DAYS = 60;

export async function listMyNotifications(userId: string, limit = 50): Promise<InboxItem[]> {
  const rows = await db()<{ id: string; title: string | null; body: string | null; url: string | null; created_at: Date; read_at: Date | null }[]>`
    select id, variables->>'title' as title, variables->>'body' as body, variables->>'url' as url, created_at, read_at
    from engagement.notifications
    where recipient_user_id = ${userId} and channel = 'in_app' and created_at > now() - make_interval(days => ${KEEP_DAYS})
    order by created_at desc limit ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    title: r.title ?? "Update",
    body: r.body ?? "",
    // Only links inside the app.
    url: r.url && r.url.startsWith("/") && !r.url.startsWith("//") ? r.url : "/notifications",
    createdAt: r.created_at,
    read: r.read_at !== null,
  }));
}

export async function countMyUnreadNotifications(userId: string): Promise<number> {
  const [row] = await db()<{ n: number }[]>`
    select count(*)::int as n from engagement.notifications
    where recipient_user_id = ${userId} and channel = 'in_app' and read_at is null
      and created_at > now() - make_interval(days => ${KEEP_DAYS})`;
  return row?.n ?? 0;
}

/** Marks everything up to now as read (called when the person opens the list). */
export async function markMyNotificationsRead(userId: string): Promise<void> {
  await db()`
    update engagement.notifications set read_at = now()
    where recipient_user_id = ${userId} and channel = 'in_app' and read_at is null`;
}
