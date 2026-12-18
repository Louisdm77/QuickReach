import "server-only";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { queuePush } from "@/modules/notifications/server";
import { db, type Sql, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, ValidationError } from "@/platform/errors";

/**
 * Admin announcements: a phone notification to every rider, business or
 * customer (optionally in one city), for things like weather, holidays or new
 * features. Only people who allowed notifications receive it. Needs
 * promotions.manage (city-limited staff can only send to their cities); every
 * announcement is recorded with its text and who sent it.
 */
export const ANNOUNCEMENT_AUDIENCES = {
  riders: "Riders",
  businesses: "Businesses (owners and staff)",
  customers: "Customers",
  everyone: "Everyone",
} as const;
export type AnnouncementAudience = keyof typeof ANNOUNCEMENT_AUDIENCES;

export type AnnouncementInput = { audience: string; cityId: string | null; title: string; body: string };
export type SentAnnouncement = { at: Date; by: string | null; audience: AnnouncementAudience; city: string | null; title: string; body: string; recipients: number };

const TITLE_MAX = 60;
const BODY_MAX = 240;

function audienceSql(sql: Sql | Tx, audience: AnnouncementAudience, cityId: string | null) {
  const riders = sql`
    select d.user_id from fleet.drivers d where d.status = 'active' and d.is_demo = false
      and (${cityId}::uuid is null or d.home_city_id = ${cityId})`;
  const businesses = sql`
    select m.user_id from org.organization_members m join org.organizations o on o.id = m.organization_id
    where m.status = 'active' and o.status = 'active' and o.is_demo = false and o.slug <> 'personal-sends'
      and (${cityId}::uuid is null or exists (select 1 from org.vendor_branches b where b.organization_id = o.id and b.city_id = ${cityId}))`;
  // Customers have no home city: "in a city" means they have ordered or sent something there.
  const customers = sql`
    select c.user_id from identity.customers c
    where ${cityId}::uuid is null
       or exists (select 1 from commerce.orders o join org.vendor_branches b on b.id = o.branch_id where o.customer_id = c.id and b.city_id = ${cityId})
       or exists (select 1 from logistics.delivery_requests r join logistics.deliveries d on d.delivery_request_id = r.id
                  where r.sender_customer_id = c.id and d.city_id = ${cityId})`;
  const parts = audience === "riders" ? [riders] : audience === "businesses" ? [businesses] : audience === "customers" ? [customers] : [riders, businesses, customers];
  return parts.reduce((acc, part) => sql`${acc} union ${part}`);
}

async function recipients(sql: Sql | Tx, audience: AnnouncementAudience, cityId: string | null): Promise<{ people: string[]; reachable: number }> {
  const rows = await sql<{ user_id: string; reachable: boolean }[]>`
    select a.user_id, exists (select 1 from engagement.push_subscriptions s where s.user_id = a.user_id) as reachable
    from (${audienceSql(sql, audience, cityId)}) a
    join identity.users u on u.id = a.user_id and u.status = 'active'`;
  return { people: rows.map((r) => r.user_id), reachable: rows.filter((r) => r.reachable).length };
}

function checkScope(actor: Actor, cityId: string | null) {
  authorize(actor, "promotions.manage", cityId ? { cityId } : {});
  const scope = platformCityScope(actor, "promotions.manage");
  if (cityId === null && scope !== "all") throw ForbiddenError("announcement.city_required");
}

function clean(input: AnnouncementInput): { audience: AnnouncementAudience; cityId: string | null; title: string; body: string } {
  if (!(input.audience in ANNOUNCEMENT_AUDIENCES)) throw ValidationError("announcement.audience", "Choose who it's for.", [{ field: "audience", issue: "Invalid." }]);
  const title = input.title.trim();
  const body = input.body.trim();
  if (title.length < 3 || title.length > TITLE_MAX) throw ValidationError("announcement.title", `Write a title of 3 to ${TITLE_MAX} characters.`, [{ field: "title", issue: "Length." }]);
  if (body.length < 5 || body.length > BODY_MAX) throw ValidationError("announcement.body", `Write a message of 5 to ${BODY_MAX} characters.`, [{ field: "body", issue: "Length." }]);
  return { audience: input.audience as AnnouncementAudience, cityId: input.cityId || null, title, body };
}

/** How many people an announcement would go to, and how many have notifications on. */
export async function previewAnnouncement(actor: Actor, audience: string, cityId: string | null): Promise<{ people: number; reachable: number }> {
  if (!(audience in ANNOUNCEMENT_AUDIENCES)) throw ValidationError("announcement.audience", "Choose who it's for.");
  checkScope(actor, cityId || null);
  const r = await recipients(db(), audience as AnnouncementAudience, cityId || null);
  return { people: r.people.length, reachable: r.reachable };
}

/** Sends it. The same text to the same people twice within 10 minutes is refused (a double click). */
export async function sendAnnouncement(actor: Actor, input: AnnouncementInput, requestId: string): Promise<{ reachable: number }> {
  const a = clean(input);
  checkScope(actor, a.cityId);
  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    // One announcement at a time, so the duplicate check below can't race.
    await tx`select pg_advisory_xact_lock(hashtext('announcements'))`;
    const [dup] = await tx<{ n: number }[]>`
      select count(*)::int as n from platform.audit_log
      where action = 'announcement.sent' and occurred_at > now() - interval '10 minutes'
        and after_state ->> 'audience' = ${a.audience} and coalesce(after_state ->> 'cityId', '') = ${a.cityId ?? ""}
        and after_state ->> 'title' = ${a.title} and after_state ->> 'body' = ${a.body}`;
    if (dup!.n > 0) throw ConflictError("announcement.duplicate", "This announcement was just sent to the same people.");
    const { people, reachable } = await recipients(tx, a.audience, a.cityId);
    if (people.length === 0) throw ConflictError("announcement.nobody", "Nobody matches that choice.");
    const id = crypto.randomUUID();
    const eventId = await emitEvent(tx, { type: "announcement.sent", aggregateType: "announcement", aggregateId: id, organizationId: null, payload: { audience: a.audience } });
    // Riders land on their page; everyone else on the home page.
    const riderIds = a.audience === "riders" || a.audience === "everyone" ? new Set(
      (await tx<{ user_id: string }[]>`select user_id from fleet.drivers where user_id = any(${people}::uuid[]) and status = 'active'`).map((r) => r.user_id),
    ) : new Set<string>();
    const others = people.filter((p) => !riderIds.has(p));
    if (riderIds.size > 0) await queuePush(tx, { userIds: [...riderIds], template: "announcement.riders", sourceEventId: eventId, message: { title: a.title, body: a.body, url: "/rider" } });
    if (others.length > 0) await queuePush(tx, { userIds: others, template: "announcement.general", sourceEventId: eventId, message: { title: a.title, body: a.body, url: "/" } });
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: null, action: "announcement.sent", resourceType: "announcement", resourceId: id,
      after: { audience: a.audience, cityId: a.cityId, title: a.title, body: a.body, people: people.length, reachable },
    });
    return { reachable };
  });
}

/** Announcements sent so far, newest first (staff who can send them). */
export async function listAnnouncements(actor: Actor): Promise<SentAnnouncement[]> {
  if (platformCityScope(actor, "promotions.manage") === "none") throw ForbiddenError("announcement.forbidden");
  const rows = await db()<{ at: Date; by: string | null; after: { audience: AnnouncementAudience; cityId: string | null; title: string; body: string; reachable: number }; city: string | null }[]>`
    select a.occurred_at as at, u.display_name as by, a.after_state as after, c.name as city
    from platform.audit_log a
    left join identity.users u on u.id = a.actor_id
    left join geo.cities c on c.id = (a.after_state ->> 'cityId')::uuid
    where a.action = 'announcement.sent'
    order by a.occurred_at desc limit 50`;
  return rows.map((r) => ({ at: r.at, by: r.by, audience: r.after.audience, city: r.city, title: r.after.title, body: r.after.body, recipients: r.after.reachable }));
}
