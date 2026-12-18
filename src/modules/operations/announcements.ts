import "server-only";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { queuePush } from "@/modules/notifications/server";
import type { JSONValue } from "postgres";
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

export type AnnouncementInput = {
  audience: string;
  cityId: string | null;
  title: string;
  body: string;
  /** Send a phone notification (default yes). */
  push?: boolean;
  /** Show a scrolling banner at the top of the app until staff turn it off. */
  banner?: boolean;
};

/** A banner showing in the app now. */
export type ActiveBanner = { id: string; audience: AnnouncementAudience; cityId: string | null; title: string; body: string; startedAt: string; by: string };

const BANNERS_KEY = "announcements.banners";
const MAX_BANNERS = 5;
export type SentAnnouncement = { at: Date; by: string | null; audience: AnnouncementAudience; city: string | null; title: string; body: string; recipients: number; push: boolean; banner: boolean };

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

/**
 * Sends it as a phone notification, a banner in the app, or both. The same
 * text to the same people twice within 10 minutes is refused (a double click).
 */
export async function sendAnnouncement(actor: Actor, input: AnnouncementInput, requestId: string): Promise<{ reachable: number; banner: boolean }> {
  const a = clean(input);
  const push = input.push !== false;
  const banner = input.banner === true;
  if (!push && !banner) throw ValidationError("announcement.channel", "Choose a phone notification, a banner in the app, or both.", [{ field: "push", issue: "Required." }]);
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
    if (people.length === 0 && !banner) throw ConflictError("announcement.nobody", "Nobody matches that choice.");
    const id = crypto.randomUUID();
    if (banner) {
      const [row] = await tx<{ value: ActiveBanner[] }[]>`select value from platform.settings where key = ${BANNERS_KEY} for update`;
      const live = Array.isArray(row?.value) ? row.value : [];
      if (live.length >= MAX_BANNERS) throw ConflictError("announcement.too_many_banners", `${MAX_BANNERS} banners are already showing. Turn one off first.`);
      const next: ActiveBanner[] = [...live, { id, audience: a.audience, cityId: a.cityId, title: a.title, body: a.body, startedAt: new Date().toISOString(), by: actor.userId }];
      await tx`
        insert into platform.settings (key, value, updated_by) values (${BANNERS_KEY}, ${tx.json(next as unknown as JSONValue)}, ${actor.userId})
        on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
    }
    const eventId = await emitEvent(tx, { type: "announcement.sent", aggregateType: "announcement", aggregateId: id, organizationId: null, payload: { audience: a.audience } });
    // Riders land on their page; everyone else on the home page.
    const riderIds = !push ? new Set<string>() : a.audience === "riders" || a.audience === "everyone" ? new Set(
      (await tx<{ user_id: string }[]>`select user_id from fleet.drivers where user_id = any(${people}::uuid[]) and status = 'active'`).map((r) => r.user_id),
    ) : new Set<string>();
    const others = push ? people.filter((p) => !riderIds.has(p)) : [];
    if (riderIds.size > 0) await queuePush(tx, { userIds: [...riderIds], template: "announcement.riders", sourceEventId: eventId, message: { title: a.title, body: a.body, url: "/rider" } });
    if (others.length > 0) await queuePush(tx, { userIds: others, template: "announcement.general", sourceEventId: eventId, message: { title: a.title, body: a.body, url: "/" } });
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: null, action: "announcement.sent", resourceType: "announcement", resourceId: id,
      after: { audience: a.audience, cityId: a.cityId, title: a.title, body: a.body, people: people.length, reachable: push ? reachable : 0, push, banner },
    });
    return { reachable: push ? reachable : 0, banner };
  });
}

/** Announcements sent so far, newest first (staff who can send them). */
export async function listAnnouncements(actor: Actor): Promise<SentAnnouncement[]> {
  if (platformCityScope(actor, "promotions.manage") === "none") throw ForbiddenError("announcement.forbidden");
  const rows = await db()<{ at: Date; by: string | null; after: { audience: AnnouncementAudience; cityId: string | null; title: string; body: string; reachable: number; push?: boolean; banner?: boolean }; city: string | null }[]>`
    select a.occurred_at as at, u.display_name as by, a.after_state as after, c.name as city
    from platform.audit_log a
    left join identity.users u on u.id = a.actor_id
    left join geo.cities c on c.id = (a.after_state ->> 'cityId')::uuid
    where a.action = 'announcement.sent'
    order by a.occurred_at desc limit 50`;
  return rows.map((r) => ({ at: r.at, by: r.by, audience: r.after.audience, city: r.city, title: r.after.title, body: r.after.body, recipients: r.after.reachable, push: r.after.push !== false, banner: r.after.banner === true }));
}

async function liveBanners(sql: Sql | Tx = db()): Promise<ActiveBanner[]> {
  const [row] = await sql<{ value: unknown }[]>`select value from platform.settings where key = ${BANNERS_KEY}`;
  return Array.isArray(row?.value) ? (row.value as ActiveBanner[]) : [];
}

/** Banners showing in the app now, for the admin page (with the city name). */
export async function listActiveBanners(actor: Actor): Promise<(ActiveBanner & { city: string | null; byName: string | null })[]> {
  if (platformCityScope(actor, "promotions.manage") === "none") throw ForbiddenError("announcement.forbidden");
  const live = await liveBanners();
  if (live.length === 0) return [];
  const names = await db()<{ id: string; name: string }[]>`
    select id, display_name as name from identity.users where id = any(${live.map((b) => b.by)}::uuid[])
    union all select id, name from geo.cities where id = any(${live.map((b) => b.cityId).filter((c): c is string => !!c)}::uuid[])`;
  const name = (id: string | null) => (id ? (names.find((n) => n.id === id)?.name ?? null) : null);
  return live.map((b) => ({ ...b, city: name(b.cityId), byName: name(b.by) }));
}

/** Turns a banner off for everyone. Same permission and city rules as sending; audited. */
export async function stopBanner(actor: Actor, bannerId: string, requestId: string): Promise<void> {
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [row] = await tx<{ value: unknown }[]>`select value from platform.settings where key = ${BANNERS_KEY} for update`;
    const live = Array.isArray(row?.value) ? (row.value as ActiveBanner[]) : [];
    const target = live.find((b) => b.id === bannerId);
    if (!target) throw ConflictError("announcement.banner_gone", "That banner is already off.");
    checkScope(actor, target.cityId);
    const next = live.filter((b) => b.id !== bannerId);
    await tx`update platform.settings set value = ${tx.json(next as unknown as JSONValue)}, updated_by = ${actor.userId}, updated_at = now() where key = ${BANNERS_KEY}`;
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: null, action: "announcement.banner_stopped", resourceType: "announcement", resourceId: bannerId,
      before: { title: target.title, audience: target.audience, cityId: target.cityId },
    });
  });
}

/**
 * The banners this visitor should see: riders see rider banners (their home
 * city), business staff see business banners (their branches' cities),
 * customers see customer banners (city ones if they've ordered or sent
 * something there, or their saved address is there), visitors only banners for
 * every city, and "everyone" banners follow the same city rules.
 * Staff in Admin see none.
 */
export async function bannersFor(actor: Actor | null): Promise<{ id: string; title: string; body: string }[]> {
  if (actor && actor.platformRoles.length > 0) return []; // staff see them on the Announcements page
  const live = await liveBanners();
  if (live.length === 0) return [];
  const sql = db();
  let kind: "riders" | "businesses" | "customers" = "customers";
  let cities: string[] = [];
  if (actor?.driverId) {
    kind = "riders";
    cities = (await sql<{ c: string }[]>`select home_city_id as c from fleet.drivers where id = ${actor.driverId}`).map((r) => r.c);
  } else if (actor && actor.memberships.length > 0) {
    kind = "businesses";
    cities = (await sql<{ c: string }[]>`
      select distinct city_id as c from org.vendor_branches where organization_id = any(${actor.memberships.map((m) => m.organizationId)}::uuid[])`).map((r) => r.c);
  } else if (actor?.customerId) {
    // Same rule as the phone notification: where they've ordered or sent something, plus their saved address.
    cities = (await sql<{ c: string }[]>`
      select a.city_id as c from identity.customers cu join geo.addresses a on a.id = cu.default_address_id where cu.id = ${actor.customerId}
      union select b.city_id from commerce.orders o join org.vendor_branches b on b.id = o.branch_id where o.customer_id = ${actor.customerId}
      union select d.city_id from logistics.delivery_requests r join logistics.deliveries d on d.delivery_request_id = r.id where r.sender_customer_id = ${actor.customerId}`).map((r) => r.c);
  }
  return live
    .filter((b) => (b.audience === "everyone" || b.audience === kind) && (b.cityId === null || cities.includes(b.cityId)))
    .map((b) => ({ id: b.id, title: b.title, body: b.body }));
}
