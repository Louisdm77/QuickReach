import "server-only";
import type { JSONValue } from "postgres";
import { coreEnv } from "@/platform/config/env";
import { db, type Tx } from "@/platform/db";
import { logger } from "@/platform/logging";
import { sendSms, smsConfigured } from "@/platform/sms";

/**
 * Text messages. Messages are queued inside the same transaction as the
 * change they announce (so nothing is announced that didn't happen), then sent
 * right after, and retried a few times if the provider fails.
 *
 * Message text is built at send time from the database, so private details
 * such as delivery codes are never copied into the message queue.
 */
export const SMS_TEMPLATES = ["delivery.customer_on_the_way", "delivery.customer_picked_up", "delivery.pickup_code_reissued", "rider.new_job", "rider.requested", "order.vendor_new"] as const;
export type SmsTemplate = (typeof SMS_TEMPLATES)[number];

const log = logger.child({ module: "notifications" });
const MAX_ATTEMPTS = 3;

export async function queueSms(
  tx: Tx,
  input: { template: SmsTemplate; phone: string; userId?: string | null; organizationId?: string | null; sourceEventId: string; variables: Record<string, string> },
): Promise<void> {
  await tx`
    insert into engagement.notifications
      (recipient_user_id, recipient_phone_e164, organization_id, category, channel, template_code, locale, source_event_id, variables, next_attempt_at)
    values (${input.userId ?? null}, ${input.phone}, ${input.organizationId ?? null},
            ${input.template.startsWith("rider.") || input.template.startsWith("order.vendor") ? "operations" : "delivery_updates"}, 'sms', ${input.template}, 'en-NG',
            ${input.sourceEventId}, ${tx.json(input.variables as JSONValue)}, now())
    on conflict on constraint notifications_idempotent do nothing`;
}

async function render(template: string, v: Record<string, string>): Promise<string | null> {
  const sql = db();
  if (template === "rider.requested") return `Dehlivar: a customer chose you for a delivery near ${v.area ?? "you"}. Open your rider page within 5 minutes to accept it.`;
  if (template === "rider.new_job") return `Dehlivar: a new delivery job is waiting near ${v.area ?? "you"}. Open your rider page to accept it.`;
  if (template === "order.vendor_new") {
    const [o] = await sql<{ reference: string; status: string }[]>`select reference, status from commerce.orders where id = ${v.orderId ?? ""}`;
    if (!o || o.status !== "pending") return null;
    return `Dehlivar: new order ${o.reference}. Open your Orders tab to accept it.`;
  }
  if (template === "delivery.pickup_code_reissued") {
    const [pickup] = await sql<{ reference: string; business: string; code: string | null; status: string; sender: string | null; slug: string }[]>`
      select d.reference, o.display_name as business, c.pickup_code as code, d.status,
             case when o.slug = 'personal-sends' then p.contact_name end as sender, o.slug
      from logistics.deliveries d
      join org.organizations o on o.id = d.organization_id
      join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
      left join logistics.delivery_codes c on c.delivery_id = d.id
      where d.id = ${v.deliveryId ?? ""}`;
    if (!pickup || !pickup.code || !["assigned", "at_pickup", "returning"].includes(pickup.status)) return null;
    if (pickup.sender) return `Dehlivar: The pickup code for the package from ${pickup.sender} has been replaced. Give your rider this new code: ${pickup.code}`;
    return `${pickup.business}: The pickup code for Dehlivar delivery ${pickup.reference} has been replaced. Give your rider this new code: ${pickup.code}`;
  }
  const [d] = await sql<{ business: string; token: string; code: string | null; status: string; sender: string | null }[]>`
    select o.display_name as business, d.tracking_token as token, c.dropoff_code as code, d.status,
           case when o.slug = 'personal-sends' then p.contact_name end as sender
    from logistics.deliveries d join org.organizations o on o.id = d.organization_id
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    left join logistics.delivery_codes c on c.delivery_id = d.id
    where d.id = ${v.deliveryId ?? ""}`;
  if (!d || d.status === "cancelled") return null; // nothing to announce any more
  const link = `${coreEnv().APP_URL}/t/${d.token}`;
  if (template === "delivery.customer_on_the_way" && d.sender) {
    return `Dehlivar: ${d.sender} sent you a package. Track it: ${link} When you receive it, give the rider this code: ${d.code}`;
  }
  if (template === "delivery.customer_picked_up" && d.sender) return `Dehlivar: the rider has the package from ${d.sender} and is on the way. Track it: ${link}`;
  if (template === "delivery.customer_on_the_way") {
    return `${d.business}: your order is being delivered by Dehlivar. Track it: ${link} When you receive it, give the rider this code: ${d.code}`;
  }
  if (template === "delivery.customer_picked_up") return `${d.business}: your rider has your package and is on the way. Track it: ${link}`;
  return null;
}

/** Sends queued text messages. Safe to run from several places at once (rows are claimed). */
export async function sendQueuedSms(limit = 20): Promise<{ sent: number; failed: number; suppressed: number }> {
  const sql = db();
  const claimed = await sql<{ id: string; phone: string; template: string; variables: Record<string, string>; attempts: number }[]>`
    update engagement.notifications n set status = 'sending', attempts = n.attempts + 1
    where n.id in (
      select id from engagement.notifications
      where channel = 'sms' and status in ('queued', 'failed') and attempts < ${MAX_ATTEMPTS}
        and (next_attempt_at is null or next_attempt_at <= now()) and created_at > now() - interval '6 hours'
      order by created_at limit ${limit}
      for update skip locked)
    returning n.id, n.recipient_phone_e164 as phone, n.template_code as template, n.variables, n.attempts`;
  const result = { sent: 0, failed: 0, suppressed: 0 };
  const configured = smsConfigured();
  for (const m of claimed) {
    const text = await render(m.template, m.variables);
    if (!text || !configured) {
      await sql`update engagement.notifications set status = 'suppressed', last_error = ${!text ? "nothing to send" : "SMS is not set up yet"} where id = ${m.id}`;
      result.suppressed++;
      continue;
    }
    try {
      const { messageId } = await sendSms(m.phone, text);
      await sql`update engagement.notifications set status = 'sent', provider = 'termii', provider_message_id = ${messageId}, sent_at = now(), last_error = null where id = ${m.id}`;
      result.sent++;
    } catch (error) {
      log.warn({ err: error, notificationId: m.id }, "sms send failed");
      await sql`
        update engagement.notifications
        set status = 'failed', last_error = ${String(error instanceof Error ? error.message : error).slice(0, 300)},
            next_attempt_at = now() + make_interval(mins => ${2 * m.attempts})
        where id = ${m.id}`;
      result.failed++;
    }
  }
  return result;
}
