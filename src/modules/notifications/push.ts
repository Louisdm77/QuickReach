import "server-only";
import type { JSONValue } from "postgres";
import { coreEnv } from "@/platform/config/env";
import { db, type Tx } from "@/platform/db";
import { logger } from "@/platform/logging";
import { pushPublicKey, sendPush } from "@/platform/push";
import { getSetting } from "@/platform/settings";

/**
 * Phone notifications. Like text messages, they are queued inside the same
 * transaction as the change they announce and sent right after the response.
 * Only people who turned notifications on get a queued message.
 */
export type PushInput = { title: string; body: string; url: string };

const log = logger.child({ module: "notifications" });
const MAX_ATTEMPTS = 3;
/** A subscription that failed this many times in a row is forgotten. */
const MAX_FAILURES = 5;

export { pushPublicKey };

export async function queuePush(
  tx: Tx,
  input: { userIds: string[]; template: string; sourceEventId: string; message: PushInput; organizationId?: string | null },
): Promise<void> {
  const users = [...new Set(input.userIds)];
  if (users.length === 0) return;
  const category = input.template.split(".")[0] ?? "general";
  await tx`
    insert into engagement.notifications
      (recipient_user_id, organization_id, category, channel, template_code, locale, source_event_id, variables, next_attempt_at)
    select s.user_id, ${input.organizationId ?? null}, ${category}, 'push', ${input.template}, 'en-NG', ${input.sourceEventId},
           ${tx.json(input.message as unknown as JSONValue)}, now()
    from (select distinct user_id from engagement.push_subscriptions where user_id = any(${users}::uuid[])) s
    on conflict on constraint notifications_idempotent do nothing`;
}

/** The people who run a business (owners, managers and staff). */
export async function businessUserIds(tx: Tx, organizationId: string): Promise<string[]> {
  const rows = await tx<{ user_id: string }[]>`
    select user_id from org.organization_members where organization_id = ${organizationId} and status = 'active'`;
  return rows.map((r) => r.user_id);
}

export type PushDevice = { endpoint: string; p256dh: string; auth: string };

/** Remembers this browser for the signed-in person (moving it over if someone else used it before). */
export async function savePushSubscription(userId: string, device: PushDevice, userAgent: string | null): Promise<void> {
  const ok =
    /^https:\/\/[^\s]{8,990}$/.test(device.endpoint) &&
    /^[A-Za-z0-9_-]{40,200}={0,2}$/.test(device.p256dh) &&
    /^[A-Za-z0-9_-]{10,100}={0,2}$/.test(device.auth);
  if (!ok) throw new Error("invalid push subscription");
  await db()`
    insert into engagement.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
    values (${userId}, ${device.endpoint}, ${device.p256dh}, ${device.auth}, ${userAgent?.slice(0, 300) ?? null})
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
      user_agent = excluded.user_agent, failures = 0`;
}

export async function removePushSubscription(userId: string, endpoint: string): Promise<void> {
  await db()`delete from engagement.push_subscriptions where user_id = ${userId} and endpoint = ${endpoint}`;
}

export async function countPushDevices(userId: string): Promise<number> {
  const [row] = await db()<{ n: number }[]>`select count(*)::int as n from engagement.push_subscriptions where user_id = ${userId}`;
  return row?.n ?? 0;
}

async function contactForPush(): Promise<string> {
  const support = await getSetting<{ email?: string | null }>("support.contact");
  if (support?.email) return `mailto:${support.email}`;
  return coreEnv().APP_URL.startsWith("https://") ? coreEnv().APP_URL : "mailto:support@quickreach.ng";
}

/** Sends queued phone notifications to every browser each person turned them on in. */
export async function sendQueuedPush(limit = 30): Promise<{ sent: number; failed: number; suppressed: number }> {
  const sql = db();
  const claimed = await sql<{ id: string; user_id: string; message: PushInput; attempts: number; template: string }[]>`
    update engagement.notifications n set status = 'sending', attempts = n.attempts + 1
    where n.id in (
      select id from engagement.notifications
      where channel = 'push' and status in ('queued', 'failed') and attempts < ${MAX_ATTEMPTS}
        and (next_attempt_at is null or next_attempt_at <= now()) and created_at > now() - interval '6 hours'
      order by created_at limit ${limit}
      for update skip locked)
    returning n.id, n.recipient_user_id as user_id, n.variables as message, n.attempts, n.template_code as template`;
  const result = { sent: 0, failed: 0, suppressed: 0 };
  if (claimed.length === 0) return result;
  const contact = await contactForPush();
  for (const n of claimed) {
    const devices = await sql<{ id: string; endpoint: string; p256dh: string; auth: string }[]>`
      select id, endpoint, p256dh, auth from engagement.push_subscriptions where user_id = ${n.user_id}`;
    if (devices.length === 0) {
      await sql`update engagement.notifications set status = 'suppressed', last_error = 'notifications are off' where id = ${n.id}`;
      result.suppressed++;
      continue;
    }
    let delivered = 0;
    let lastError: string | null = null;
    for (const d of devices) {
      try {
        const outcome = await sendPush(d, { ...n.message, tag: `${n.template}:${n.message.url}` }, contact);
        if (outcome === "gone") {
          await sql`delete from engagement.push_subscriptions where id = ${d.id}`;
        } else {
          delivered++;
          await sql`update engagement.push_subscriptions set last_success_at = now(), failures = 0 where id = ${d.id}`;
        }
      } catch (error) {
        lastError = String(error instanceof Error ? error.message : error).slice(0, 300);
        log.warn({ err: error, notificationId: n.id }, "push send failed");
        await sql`update engagement.push_subscriptions set failures = failures + 1 where id = ${d.id}`;
        await sql`delete from engagement.push_subscriptions where id = ${d.id} and failures >= ${MAX_FAILURES}`;
      }
    }
    if (delivered > 0) {
      await sql`update engagement.notifications set status = 'sent', provider = 'webpush', sent_at = now(), last_error = null where id = ${n.id}`;
      result.sent++;
    } else if (lastError) {
      await sql`
        update engagement.notifications set status = 'failed', last_error = ${lastError},
          next_attempt_at = now() + make_interval(mins => ${2 * n.attempts}) where id = ${n.id}`;
      result.failed++;
    } else {
      await sql`update engagement.notifications set status = 'suppressed', last_error = 'notifications are off' where id = ${n.id}`;
      result.suppressed++;
    }
  }
  return result;
}
