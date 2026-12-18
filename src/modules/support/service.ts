import "server-only";
import { type Actor, authorize, PLATFORM_ROLE_PERMISSIONS, platformCityScope } from "@/modules/access";
import { queuePush } from "@/modules/notifications/server";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { referenceCode } from "@/platform/ids";
import { normalizePhone } from "@/platform/phone";
import { getSetting, putSetting } from "@/platform/settings";
import { SUPPORT_TOPICS, type SupportTopic } from "./topics";

/**
 * Help and support.
 *
 * Anyone signed in can write to Dehlivar. Each conversation is a ticket
 * (engagement.support_tickets) with its messages; staff answer from the admin
 * inbox, and the person gets a phone notification when they do. The phone,
 * WhatsApp and email shown on the help page are kept in platform.settings and
 * changed by staff in the app.
 */

// ------------------------------------------------------------------ staff alerts

/** Platform roles that answer support: every role whose permissions include support.respond. */
const SUPPORT_ROLES = Object.entries(PLATFORM_ROLE_PERMISSIONS)
  .filter(([, permissions]) => permissions.includes("support.respond"))
  .map(([role]) => role);

/** Phone notification to everyone who answers support (only those who turned notifications on get it). */
async function alertSupportStaff(tx: Tx, eventId: string, template: string, title: string, body: string, reference: string): Promise<void> {
  const staff = await tx<{ user_id: string }[]>`
    select distinct user_id from identity.platform_role_grants
    where revoked_at is null and role_code = any(${SUPPORT_ROLES}::text[])`;
  await queuePush(tx, { userIds: staff.map((s) => s.user_id), template, sourceEventId: eventId, message: { title, body, url: `/ops/support/${reference}` } });
}

// ------------------------------------------------------------------ contact

export type SupportContact = { phone: string | null; whatsapp: string | null; email: string | null; hours: string | null };
const CONTACT_KEY = "support.contact";
const EMPTY_CONTACT: SupportContact = { phone: null, whatsapp: null, email: null, hours: null };

export async function getSupportContact(): Promise<SupportContact> {
  const stored = await getSetting<Partial<SupportContact>>(CONTACT_KEY);
  return { ...EMPTY_CONTACT, ...(stored ?? {}) };
}

export async function saveSupportContact(
  actor: Actor,
  input: { phone: string; whatsapp: string; email: string; hours: string },
  requestId: string,
): Promise<void> {
  authorize(actor, "platform.config.manage");
  const errors: { field: string; issue: string }[] = [];
  const phone = input.phone.trim() ? normalizePhone(input.phone) : null;
  if (input.phone.trim() && !phone) errors.push({ field: "phone", issue: "Enter a valid phone number." });
  const whatsapp = input.whatsapp.trim() ? normalizePhone(input.whatsapp) : null;
  if (input.whatsapp.trim() && !whatsapp) errors.push({ field: "whatsapp", issue: "Enter a valid WhatsApp number." });
  const email = input.email.trim().toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push({ field: "email", issue: "Enter a valid email address." });
  const hours = input.hours.trim().replace(/\s+/g, " ").slice(0, 120) || null;
  if (errors.length) throw ValidationError("support.contact_invalid", "Check the highlighted details.", errors);
  const value: SupportContact = { phone, whatsapp, email, hours };
  await putSetting(CONTACT_KEY, value, actor.userId);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, (tx) =>
    recordAudit(tx, { actorId: actor.userId, organizationId: null, action: "support.contact_updated", resourceType: "support_contact", resourceId: actor.userId, after: { key: CONTACT_KEY, ...value } }),
  );
}

// ------------------------------------------------------------------ tickets

export { SUPPORT_TOPICS, type SupportTopic };

const OPEN_LIMIT = 5;
const MESSAGE_MIN = 5;
const MESSAGE_MAX = 2000;

export type TicketStatus = "open" | "pending_customer" | "pending_internal" | "resolved" | "closed";
export type TicketSummary = {
  reference: string;
  topic: string;
  subject: string;
  status: TicketStatus;
  lastMessageAt: Date;
  createdAt: Date;
  /** For the person: support replied since they last looked. For staff: waiting for an answer. */
  needsAttention: boolean;
  requester?: { name: string; email: string | null; phone: string | null; role: string };
};
export type TicketMessage = { id: string; from: "you" | "support" | "system"; authorName: string | null; body: string; at: Date };
export type TicketView = TicketSummary & { messages: TicketMessage[]; linkedTo: string | null };

function cleanMessage(raw: string): string {
  const body = raw.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (body.length < MESSAGE_MIN) throw ValidationError("support.message_short", "Tell us a bit more (at least a few words).", [{ field: "message", issue: "Too short." }]);
  if (body.length > MESSAGE_MAX) throw ValidationError("support.message_long", `Keep it under ${MESSAGE_MAX} characters.`, [{ field: "message", issue: "Too long." }]);
  return body;
}

function subjectOf(body: string): string {
  const line = body.split("\n")[0]!.replace(/\s+/g, " ").trim();
  return line.length > 80 ? `${line.slice(0, 77)}...` : line.padEnd(3, ".");
}

/** An order or delivery reference the person typed, linked only if it is theirs. */
async function linkReference(tx: Tx, userId: string, raw: string | null): Promise<{ orderId: string | null; deliveryId: string | null; organizationId: string | null }> {
  const none = { orderId: null, deliveryId: null, organizationId: null };
  const ref = (raw ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2,4}-[2-9A-HJKMNP-Z]{7}$/.test(ref)) return none;
  const [order] = await tx<{ id: string; organization_id: string }[]>`
    select o.id, o.organization_id from commerce.orders o
    where o.reference = ${ref} and (
      exists (select 1 from identity.customers c where c.id = o.customer_id and c.user_id = ${userId})
      or exists (select 1 from org.organization_members m where m.organization_id = o.organization_id and m.user_id = ${userId} and m.status = 'active'))`;
  if (order) return { orderId: order.id, deliveryId: null, organizationId: order.organization_id };
  const [delivery] = await tx<{ id: string; organization_id: string }[]>`
    select d.id, d.organization_id from logistics.deliveries d
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    where d.reference = ${ref} and (
      exists (select 1 from identity.customers c where c.id = r.sender_customer_id and c.user_id = ${userId})
      or exists (select 1 from org.organization_members m where m.organization_id = d.organization_id and m.user_id = ${userId} and m.status = 'active')
      or exists (select 1 from fleet.drivers dr where dr.id = d.assigned_driver_id and dr.user_id = ${userId})
      or exists (select 1 from logistics.delivery_assignments a join fleet.drivers dr on dr.id = a.driver_id
                 where a.delivery_id = d.id and dr.user_id = ${userId}))`;
  if (delivery) return { orderId: null, deliveryId: delivery.id, organizationId: null };
  return none;
}

/** Start a conversation with Dehlivar support. */
export async function openTicket(
  userId: string,
  input: { topic: string; message: string; reference: string | null },
  requestId: string,
): Promise<{ reference: string }> {
  if (!(input.topic in SUPPORT_TOPICS)) throw ValidationError("support.topic_required", "Choose what it's about.", [{ field: "topic", issue: "Required." }]);
  const body = cleanMessage(input.message);
  return withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    const [{ open } = { open: 0 }] = await tx<{ open: number }[]>`
      select count(*)::int as open from engagement.support_tickets where requester_user_id = ${userId} and status not in ('resolved', 'closed')`;
    if (open >= OPEN_LIMIT) {
      throw ConflictError("support.too_many_open", "You already have several open conversations. Please continue in one of them below.");
    }
    const link = await linkReference(tx, userId, input.reference);
    const reference = referenceCode("ST");
    const [t] = await tx<{ id: string }[]>`
      insert into engagement.support_tickets
        (reference, requester_user_id, organization_id, order_id, delivery_id, category, subject, requester_seen_at, last_message_at)
      values (${reference}, ${userId}, ${link.organizationId}, ${link.orderId}, ${link.deliveryId}, ${input.topic}, ${subjectOf(body)}, now(), now())
      returning id`;
    await tx`insert into engagement.support_messages (ticket_id, author_user_id, author_role, body) values (${t!.id}, ${userId}, 'requester', ${body})`;
    const eventId = await emitEvent(tx, { type: "support.ticket_opened", aggregateType: "support_ticket", aggregateId: t!.id, organizationId: null, payload: { reference } });
    await alertSupportStaff(tx, eventId, "support.staff_new_ticket", `New help request ${reference}`, subjectOf(body), reference);
    return { reference };
  });
}

type TicketRow = {
  id: string; reference: string; category: SupportTopic; subject: string; status: TicketStatus;
  last_message_at: Date; created_at: Date; requester_seen_at: Date | null; last_agent_at: Date | null; last_requester_at: Date | null;
  name: string; email: string | null; phone: string | null; role: string; linked: string | null;
};

function ticketColumns(sql: ReturnType<typeof db> | Tx) {
  return sql`
    t.id, t.reference, t.category, t.subject, t.status, t.last_message_at, t.created_at, t.requester_seen_at,
    (select max(m.created_at) from engagement.support_messages m where m.ticket_id = t.id and m.author_role = 'agent' and not m.is_internal) as last_agent_at,
    (select max(m.created_at) from engagement.support_messages m where m.ticket_id = t.id and m.author_role = 'requester') as last_requester_at,
    u.display_name as name, u.email::text as email, u.phone_e164 as phone,
    case when exists (select 1 from identity.platform_role_grants p where p.user_id = u.id and p.revoked_at is null) then 'Dehlivar staff'
         when exists (select 1 from fleet.drivers d where d.user_id = u.id) then 'Rider'
         when exists (select 1 from org.organization_members m where m.user_id = u.id and m.status = 'active') then 'Business'
         else 'Customer' end as role,
    coalesce((select o.reference from commerce.orders o where o.id = t.order_id), (select d.reference from logistics.deliveries d where d.id = t.delivery_id)) as linked`;
}

function toSummary(r: TicketRow, forStaff: boolean): TicketSummary {
  const needsAttention = forStaff
    ? r.status === "open" || r.status === "pending_internal"
    : r.last_agent_at !== null && (r.requester_seen_at === null || r.last_agent_at > r.requester_seen_at);
  return {
    reference: r.reference,
    topic: SUPPORT_TOPICS[r.category] ?? "Something else",
    subject: r.subject,
    status: r.status,
    lastMessageAt: r.last_message_at,
    createdAt: r.created_at,
    needsAttention,
    ...(forStaff ? { requester: { name: r.name, email: r.email, phone: r.phone, role: r.role } } : {}),
  };
}

async function messagesOf(ticketId: string, viewerId: string, forStaff: boolean): Promise<TicketMessage[]> {
  const rows = await db()<{ id: string; author_role: string; author_user_id: string | null; name: string | null; body: string; created_at: Date }[]>`
    select m.id, m.author_role, m.author_user_id, split_part(u.display_name, ' ', 1) as name, m.body, m.created_at
    from engagement.support_messages m left join identity.users u on u.id = m.author_user_id
    where m.ticket_id = ${ticketId} and not m.is_internal order by m.created_at, m.id`;
  return rows.map((m) => ({
    id: m.id,
    from: m.author_role === "system" ? "system" : forStaff ? (m.author_role === "agent" ? "you" : "support") : m.author_user_id === viewerId && m.author_role === "requester" ? "you" : "support",
    authorName: m.author_role === "agent" ? (m.name ? `${m.name} (Dehlivar)` : "Dehlivar support") : m.name,
    body: m.body,
    at: m.created_at,
  }));
}

export async function listMyTickets(userId: string): Promise<TicketSummary[]> {
  const sql = db();
  const rows = await sql<TicketRow[]>`
    select ${ticketColumns(sql)} from engagement.support_tickets t join identity.users u on u.id = t.requester_user_id
    where t.requester_user_id = ${userId} order by t.last_message_at desc limit 50`;
  return rows.map((r) => toSummary(r, false));
}

/** Opens one of the person's conversations and marks support's replies as read. */
export async function getMyTicket(userId: string, reference: string): Promise<TicketView> {
  const sql = db();
  const [r] = await sql<TicketRow[]>`
    select ${ticketColumns(sql)} from engagement.support_tickets t join identity.users u on u.id = t.requester_user_id
    where t.reference = ${reference.trim().toUpperCase()} and t.requester_user_id = ${userId}`;
  if (!r) throw NotFoundError("support_ticket");
  await sql`update engagement.support_tickets set requester_seen_at = now() where id = ${r.id}`;
  return { ...toSummary(r, false), needsAttention: false, messages: await messagesOf(r.id, userId, false), linkedTo: r.linked };
}

export async function countMyUnreadTickets(userId: string): Promise<number> {
  const [row] = await db()<{ n: number }[]>`
    select count(*)::int as n from engagement.support_tickets t
    where t.requester_user_id = ${userId} and exists (
      select 1 from engagement.support_messages m where m.ticket_id = t.id and m.author_role = 'agent' and not m.is_internal
        and (t.requester_seen_at is null or m.created_at > t.requester_seen_at))`;
  return row?.n ?? 0;
}

export async function replyToMyTicket(userId: string, reference: string, message: string, requestId: string): Promise<void> {
  const body = cleanMessage(message);
  await withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    const [t] = await tx<{ id: string; reference: string; status: TicketStatus }[]>`
      select id, reference, status from engagement.support_tickets where reference = ${reference.trim().toUpperCase()} and requester_user_id = ${userId} for update`;
    if (!t) throw NotFoundError("support_ticket");
    if (t.status === "closed") throw ConflictError("support.closed", "This conversation is closed. Start a new one below if you still need help.");
    const [{ recent } = { recent: 0 }] = await tx<{ recent: number }[]>`
      select count(*)::int as recent from engagement.support_messages
      where ticket_id = ${t.id} and author_role = 'requester' and created_at > now() - interval '10 minutes'`;
    if (recent >= 10) throw ConflictError("support.slow_down", "You've sent a lot of messages. Please wait for a reply.");
    const [last] = await tx<{ author_role: string }[]>`
      select author_role from engagement.support_messages where ticket_id = ${t.id} order by created_at desc limit 1`;
    await tx`insert into engagement.support_messages (ticket_id, author_user_id, author_role, body) values (${t.id}, ${userId}, 'requester', ${body})`;
    await tx`
      update engagement.support_tickets set status = 'open', resolved_at = null, last_message_at = now(), requester_seen_at = now()
      where id = ${t.id}`;
    // Alert staff when this reply puts the conversation back in their queue (they had answered or closed it),
    // not for every follow-up while it is already waiting for them.
    if (last?.author_role !== "requester" || t.status === "resolved") {
      const eventId = await emitEvent(tx, { type: "support.customer_replied", aggregateType: "support_ticket", aggregateId: t.id, organizationId: null, payload: { reference: t.reference } });
      await alertSupportStaff(tx, eventId, "support.staff_reply", `New reply on ${t.reference}`, subjectOf(body), t.reference);
    }
  });
}

// ------------------------------------------------------------------ staff

function requireSupportStaff(actor: Actor, permission: "support.view" | "support.respond") {
  // Tickets are not tied to a city, so any staff member with the permission may see them.
  if (platformCityScope(actor, permission) === "none") throw ForbiddenError("support.forbidden", { userId: actor.userId, permission });
}

export type TicketFilter = "waiting" | "answered" | "done";

export async function listTickets(actor: Actor, filter: TicketFilter): Promise<TicketSummary[]> {
  requireSupportStaff(actor, "support.view");
  const statuses: TicketStatus[] = filter === "waiting" ? ["open", "pending_internal"] : filter === "answered" ? ["pending_customer"] : ["resolved", "closed"];
  const sql = db();
  const rows = await sql<TicketRow[]>`
    select ${ticketColumns(sql)} from engagement.support_tickets t join identity.users u on u.id = t.requester_user_id
    where t.status in ${sql(statuses)}
    order by ${filter === "waiting" ? sql`t.last_message_at asc` : sql`t.last_message_at desc`} limit 100`;
  return rows.map((r) => toSummary(r, true));
}

export async function countOpenTickets(actor: Actor): Promise<number> {
  if (platformCityScope(actor, "support.view") === "none") return 0;
  const [row] = await db()<{ n: number }[]>`select count(*)::int as n from engagement.support_tickets where status in ('open', 'pending_internal')`;
  return row?.n ?? 0;
}

export async function getTicket(actor: Actor, reference: string): Promise<TicketView> {
  requireSupportStaff(actor, "support.view");
  const sql = db();
  const [r] = await sql<TicketRow[]>`
    select ${ticketColumns(sql)} from engagement.support_tickets t join identity.users u on u.id = t.requester_user_id
    where t.reference = ${reference.trim().toUpperCase()}`;
  if (!r) throw NotFoundError("support_ticket");
  return { ...toSummary(r, true), messages: await messagesOf(r.id, actor.userId, true), linkedTo: r.linked };
}

/** Staff answer: the person gets a phone notification. */
export async function replyAsAgent(actor: Actor, reference: string, message: string, alsoResolve: boolean, requestId: string): Promise<void> {
  requireSupportStaff(actor, "support.respond");
  const body = cleanMessage(message);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [t] = await tx<{ id: string; requester_user_id: string; reference: string; status: TicketStatus }[]>`
      select id, requester_user_id, reference, status from engagement.support_tickets where reference = ${reference.trim().toUpperCase()} for update`;
    if (!t) throw NotFoundError("support_ticket");
    await tx`insert into engagement.support_messages (ticket_id, author_user_id, author_role, body) values (${t.id}, ${actor.userId}, 'agent', ${body})`;
    const status: TicketStatus = alsoResolve ? "resolved" : "pending_customer";
    await tx`
      update engagement.support_tickets set status = ${status}, last_message_at = now(), assigned_to = coalesce(assigned_to, ${actor.userId}),
        resolved_at = ${alsoResolve ? tx`now()` : tx`null`}
      where id = ${t.id}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: null, action: "support.replied", resourceType: "support_ticket", resourceId: t.id, after: { status } });
    const eventId = await emitEvent(tx, { type: "support.agent_replied", aggregateType: "support_ticket", aggregateId: t.id, organizationId: null, payload: { reference: t.reference } });
    await queuePush(tx, {
      userIds: [t.requester_user_id], template: "support.reply", sourceEventId: eventId,
      message: { title: "Dehlivar support replied", body: body.length > 120 ? `${body.slice(0, 117)}...` : body, url: `/help/${t.reference}` },
    });
  });
}

export async function setTicketStatus(actor: Actor, reference: string, status: "resolved" | "closed" | "open", requestId: string): Promise<void> {
  requireSupportStaff(actor, "support.respond");
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [t] = await tx<{ id: string; status: TicketStatus }[]>`
      select id, status from engagement.support_tickets where reference = ${reference.trim().toUpperCase()} for update`;
    if (!t) throw NotFoundError("support_ticket");
    if (t.status === status) return;
    await tx`
      update engagement.support_tickets set status = ${status},
        resolved_at = ${status === "open" ? tx`null` : tx`coalesce(resolved_at, now())`}
      where id = ${t.id}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: null, action: "support.status_changed", resourceType: "support_ticket", resourceId: t.id, before: { status: t.status }, after: { status } });
  });
}
