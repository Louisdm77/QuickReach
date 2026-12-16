import "server-only";
import { type Actor, platformCityScope } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ForbiddenError } from "@/platform/errors";
import { normalizePhone } from "@/platform/phone";

/**
 * Admin "People": everyone with an account, what kind of account it is, and
 * how much they have used Dehlivar. Staff with customer-viewing rights only.
 * Downloads are recorded in the audit log because they contain personal data.
 */
export type PersonRole = "customer" | "business" | "rider" | "staff" | "none";
export const PERSON_ROLES: Record<PersonRole, string> = {
  customer: "Customer",
  business: "Business",
  rider: "Rider",
  staff: "Dehlivar staff",
  none: "Not chosen yet",
};

export type Person = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: PersonRole;
  /** Business name, rider status or staff role. */
  detail: string | null;
  status: string;
  joinedAt: Date;
  address: string | null;
  /** Shop orders placed (customers). */
  orders: number;
  /** Packages sent (customers). */
  sends: number;
  /** Deliveries completed (riders) or requested (businesses). */
  deliveries: number;
};

export type PersonStatus = "active" | "suspended";
export type PeopleFilter = { q?: string | null; role?: PersonRole | null; status?: PersonStatus | null };
export type PeopleStatusCounts = Record<PersonStatus, number>;
export const PEOPLE_PAGE_SIZE = 50;
const EXPORT_MAX = 50_000;

function requireViewer(actor: Actor) {
  // People are not tied to a city, so any staff member with the right may see them.
  if (platformCityScope(actor, "customers.view") === "none") throw ForbiddenError("people.forbidden", { userId: actor.userId });
}

function searchTerms(raw: string | null | undefined): { text: string | null; phone: string | null } {
  const q = (raw ?? "").trim().slice(0, 80);
  if (!q) return { text: null, phone: null };
  const digits = q.replace(/[\s()-]/g, "");
  return { text: q, phone: /^\+?\d{6,}$/.test(digits) ? (normalizePhone(digits) ?? digits) : null };
}

async function query(filter: PeopleFilter, limit: number, offset: number): Promise<{ rows: Person[]; total: number }> {
  const sql = db();
  const { text, phone } = searchTerms(filter.q);
  const like = text ? `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const role = filter.role && filter.role in PERSON_ROLES ? filter.role : null;
  const status = filter.status === "active" || filter.status === "suspended" ? filter.status : null;
  const rows = await sql<(Omit<Person, "orders" | "sends" | "deliveries"> & { orders: number; sends: number; deliveries: number; total: number })[]>`
    with people as (
      select u.id, u.display_name as name, u.email::text as email, u.phone_e164 as phone, u.status, u.created_at as "joinedAt",
        case
          when exists (select 1 from identity.platform_role_grants g where g.user_id = u.id and g.revoked_at is null) then 'staff'
          when exists (select 1 from fleet.drivers d where d.user_id = u.id and d.status <> 'offboarded') then 'rider'
          when exists (select 1 from org.organization_members m where m.user_id = u.id and m.status = 'active') then 'business'
          when exists (select 1 from identity.customers c where c.user_id = u.id) then 'customer'
          else 'none' end as role
      from identity.users u
      where u.status <> 'deleted'
        and (${status}::text is null or u.status = ${status})
        and (${like}::text is null or u.display_name ilike ${like} or u.email::text ilike ${like} or u.phone_e164 like ${phone ? `%${phone}%` : null})
    )
    select p.*, count(*) over ()::int as total,
      case p.role
        when 'business' then (select string_agg(o.display_name, ', ') from org.organization_members m join org.organizations o on o.id = m.organization_id
                              where m.user_id = p.id and m.status = 'active')
        when 'rider' then (select case d.status when 'active' then 'Approved' when 'pending_verification' then 'Waiting for approval'
                                  when 'applicant' then 'Applying' when 'suspended' then 'Suspended' else d.status end
                           from fleet.drivers d where d.user_id = p.id)
        when 'staff' then (select string_agg(distinct replace(g.role_code, '_', ' '), ', ') from identity.platform_role_grants g where g.user_id = p.id and g.revoked_at is null)
        else null end as detail,
      (select concat_ws(', ', a.line1, a.area) from identity.customers c join geo.addresses a on a.id = c.default_address_id where c.user_id = p.id) as address,
      (select count(*)::int from commerce.orders o join identity.customers c on c.id = o.customer_id where c.user_id = p.id) as orders,
      (select count(*)::int from logistics.delivery_requests r join identity.customers c on c.id = r.sender_customer_id where c.user_id = p.id) as sends,
      case p.role
        when 'rider' then (select count(*)::int from logistics.deliveries d join fleet.drivers dr on dr.id = d.assigned_driver_id
                           where dr.user_id = p.id and d.status = 'delivered')
        when 'business' then (select count(*)::int from logistics.deliveries d join org.organization_members m on m.organization_id = d.organization_id
                              where m.user_id = p.id and m.status = 'active')
        else 0 end as deliveries
    from people p
    where ${role}::text is null or p.role = ${role}
    order by p."joinedAt" desc, p.id
    limit ${limit} offset ${offset}`;
  const total = rows[0]?.total ?? 0;
  return { rows: rows.map(({ total: _t, ...person }) => ({ ...person, role: person.role as PersonRole })), total };
}

export async function listPeople(actor: Actor, filter: PeopleFilter, page = 1): Promise<{ people: Person[]; total: number; page: number; pages: number }> {
  requireViewer(actor);
  const safePage = Number.isInteger(page) && page > 0 ? Math.min(page, 10_000) : 1;
  const { rows, total } = await query(filter, PEOPLE_PAGE_SIZE, (safePage - 1) * PEOPLE_PAGE_SIZE);
  return { people: rows, total, page: safePage, pages: Math.max(1, Math.ceil(total / PEOPLE_PAGE_SIZE)) };
}

/** Status totals make suspended accounts discoverable without paging through everyone. */
export async function countPeopleStatuses(actor: Actor): Promise<PeopleStatusCounts> {
  requireViewer(actor);
  const rows = await db()<{ status: PersonStatus; n: number }[]>`
    select status, count(*)::int as n from identity.users
    where status in ('active', 'suspended') group by status`;
  const counts: PeopleStatusCounts = { active: 0, suspended: 0 };
  for (const row of rows) counts[row.status] = row.n;
  return counts;
}
/** Everyone matching the filter, for the spreadsheet download. Recorded in the audit log. */
export async function exportPeople(actor: Actor, filter: PeopleFilter, requestId: string): Promise<Person[]> {
  requireViewer(actor);
  const { rows } = await query(filter, EXPORT_MAX, 0);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, (tx) =>
    recordAudit(tx, {
      actorId: actor.userId,
      organizationId: null,
      action: "people.exported",
      resourceType: "people_list",
      resourceId: actor.userId,
      after: { count: rows.length, search: filter.q ?? null, role: filter.role ?? null, status: filter.status ?? null },
    }),
  );
  return rows;
}

export async function countPeople(actor: Actor): Promise<Record<PersonRole, number>> {
  requireViewer(actor);
  const rows = await db()<{ role: PersonRole; n: number }[]>`
    select case
        when exists (select 1 from identity.platform_role_grants g where g.user_id = u.id and g.revoked_at is null) then 'staff'
        when exists (select 1 from fleet.drivers d where d.user_id = u.id and d.status <> 'offboarded') then 'rider'
        when exists (select 1 from org.organization_members m where m.user_id = u.id and m.status = 'active') then 'business'
        when exists (select 1 from identity.customers c where c.user_id = u.id) then 'customer'
        else 'none' end as role, count(*)::int as n
    from identity.users u where u.status <> 'deleted' group by 1`;
  const counts: Record<PersonRole, number> = { customer: 0, business: 0, rider: 0, staff: 0, none: 0 };
  for (const r of rows) counts[r.role] = r.n;
  return counts;
}
