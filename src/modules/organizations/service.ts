import "server-only";
import { assertCanBecome } from "@/modules/identity/server";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { db, type Tx, withTransaction } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { emitEvent, recordAudit } from "@/platform/events";
import { referenceCode } from "@/platform/ids";
import { normalizePhone } from "@/platform/phone";
import type { BranchInput, RegisterBusinessInput } from "./validation";
import { slugify } from "./validation";

/**
 * Business (organization + vendor + branches) lifecycle.
 * Every function takes the verified actor and checks authorization itself.
 */

const MAX_PENDING_APPLICATIONS = 3;

async function assertCityAndPin(tx: Tx, input: BranchInput): Promise<void> {
  const [city] = await tx<{ ok: boolean; country_active: boolean }[]>`
    select geo.is_near_city(extensions.st_setsrid(extensions.st_makepoint(${input.longitude}, ${input.latitude}), 4326), c.id) as ok,
           co.is_active as country_active
    from geo.cities c
    join geo.regions r on r.id = c.region_id
    join geo.countries co on co.code = r.country_code
    where c.id = ${input.cityId}`;
  if (!city || !city.country_active) throw ValidationError("branch.city_unavailable", "Dehlivar isn't available in that city yet.");
  if (!city.ok) {
    throw ValidationError("branch.location_outside_city", "That map location is not in the city you chose. Set the pin at the branch itself.", [
      { field: "latitude", issue: "Location is outside the chosen city." },
    ]);
  }
}

async function insertBranch(tx: Tx, organizationId: string, vendorId: string, input: BranchInput, code: string): Promise<string> {
  const [address] = await tx<{ id: string }[]>`
    insert into geo.addresses (organization_id, label, line1, area, landmark, city_id, contact_phone_e164)
    values (${organizationId}, ${input.branchName}, ${input.line1}, ${input.area}, ${input.landmark}, ${input.cityId}, ${input.phone})
    returning id`;
  const point = tx`extensions.st_setsrid(extensions.st_makepoint(${input.longitude}, ${input.latitude}), 4326)`;
  await tx`
    insert into geo.locations (address_id, point, source, accuracy_m, verification)
    values (${address!.id}, ${point}, ${input.accuracyM !== null && input.accuracyM !== undefined ? "gps" : "map_pin"},
            ${input.accuracyM ?? null}, 'customer_confirmed')`;
  const [branch] = await tx<{ id: string }[]>`
    insert into org.vendor_branches (organization_id, vendor_id, name, code, address_id, point, city_id, phone_e164)
    values (${organizationId}, ${vendorId}, ${input.branchName}, ${code}, ${address!.id}, ${point}, ${input.cityId}, ${input.phone})
    returning id`;
  return branch!.id;
}

// --------------------------------------------------------------- register

export async function registerBusiness(userId: string, input: RegisterBusinessInput, requestId: string): Promise<{ slug: string }> {
  return withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    await assertCanBecome(tx, userId, "business");
    const [pending] = await tx<{ n: number }[]>`
      select count(*)::int as n from org.organizations where created_by = ${userId} and status = 'pending_verification'`;
    if ((pending?.n ?? 0) >= MAX_PENDING_APPLICATIONS) {
      throw ConflictError("organization.too_many_pending", "You already have businesses waiting for review. Please wait for them to be checked.");
    }

    const [type] = await tx`select 1 from org.vendor_types where code = ${input.vendorType} and is_active`;
    if (!type) throw ValidationError("organization.vendor_type_invalid", "Choose the kind of business.", [{ field: "vendorType", issue: "Unknown type." }]);

    await assertCityAndPin(tx, input);
    const [country] = await tx<{ code: string }[]>`
      select r.country_code as code from geo.cities c join geo.regions r on r.id = c.region_id where c.id = ${input.cityId}`;

    // Readable, unique slug: the name, plus a short random suffix only if taken.
    const base = slugify(input.businessName);
    const taken = await tx<{ slug: string }[]>`select slug::text as slug from org.organizations where slug = ${base}`;
    const slug = taken.length === 0 ? base : `${base.slice(0, 40)}-${referenceCode("QR", 4).slice(3).toLowerCase()}`;

    const [org] = await tx<{ id: string }[]>`
      insert into org.organizations (slug, display_name, country_code, status, contact_phone_e164, created_by)
      values (${slug}, ${input.businessName}, ${country!.code}, 'pending_verification', ${input.phone}, ${userId})
      returning id`;
    const [vendor] = await tx<{ id: string }[]>`
      insert into org.vendors (organization_id, vendor_type_code, sells_on_marketplace, uses_logistics, status)
      values (${org!.id}, ${input.vendorType}, ${input.sellsOnMarketplace}, ${input.usesLogistics}, 'draft')
      returning id`;
    await tx`
      insert into org.organization_members (organization_id, user_id, role_code, all_branches, status)
      values (${org!.id}, ${userId}, 'owner', true, 'active')`;
    const branchId = await insertBranch(tx, org!.id, vendor!.id, input, slugify(input.branchName, 30));

    await recordAudit(tx, { actorId: userId, organizationId: org!.id, action: "organization.registered", resourceType: "organization", resourceId: org!.id, after: { slug, vendorType: input.vendorType } });
    await emitEvent(tx, { type: "organization.registered", aggregateType: "organization", aggregateId: org!.id, organizationId: org!.id, payload: { slug, branchId } });
    return { slug };
  });
}

// ------------------------------------------------------------ member views

export type MyBusiness = { slug: string; name: string; status: string; role: string; reviewNote: string | null };

export async function listMyBusinesses(userId: string): Promise<MyBusiness[]> {
  const rows = await db()<MyBusiness[]>`
    select o.slug::text as slug, o.display_name as name, o.status, m.role_code as role, o.review_note as "reviewNote"
    from org.organization_members m join org.organizations o on o.id = m.organization_id
    where m.user_id = ${userId} and m.status = 'active'
    order by o.created_at`;
  return [...rows];
}

export type BusinessOverview = {
  id: string;
  slug: string;
  name: string;
  status: string;
  reviewNote: string | null;
  vendorType: string;
  vendorTypeName: string;
  sellsOnMarketplace: boolean;
  usesLogistics: boolean;
  canManageBranches: boolean;
  /** The phone customers and riders call about the business. */
  contactPhone: string | null;
  /** Owners can change the business name and phone. */
  canEditDetails: boolean;
  branches: { id: string; name: string; line1: string; area: string | null; landmark: string | null; city: string; cityId: string; phone: string | null; latitude: number; longitude: number }[];
};

export async function getBusinessOverview(actor: Actor, slug: string): Promise<BusinessOverview> {
  const sql = db();
  const [org] = await sql<Omit<BusinessOverview, "branches" | "canManageBranches" | "canEditDetails">[]>`
    select o.id, o.slug::text as slug, o.display_name as name, o.status, o.review_note as "reviewNote", o.contact_phone_e164 as "contactPhone",
           v.vendor_type_code as "vendorType", t.name as "vendorTypeName",
           v.sells_on_marketplace as "sellsOnMarketplace", v.uses_logistics as "usesLogistics"
    from org.organizations o
    join org.vendors v on v.organization_id = o.id
    join org.vendor_types t on t.code = v.vendor_type_code
    where o.slug = ${slug}`;
  // Same answer for "does not exist" and "not yours" (no probing of business names).
  if (!org) throw NotFoundError("organization");
  const membership = actor.memberships.find((m) => m.organizationId === org.id);
  if (!membership) throw NotFoundError("organization");

  const branches = await sql<BusinessOverview["branches"]>`
    select b.id, b.name, a.line1, a.area, a.landmark, c.name as city, c.id as "cityId", b.phone_e164 as phone,
           extensions.st_y(b.point) as latitude, extensions.st_x(b.point) as longitude
    from org.vendor_branches b
    join geo.addresses a on a.id = b.address_id
    join geo.cities c on c.id = b.city_id
    where b.organization_id = ${org.id} and b.is_active
    order by b.created_at`;
  const visible = membership.branchIds === null ? [...branches] : branches.filter((b) => membership.branchIds?.includes(b.id));
  const canManageBranches = (() => {
    try {
      authorize(actor, "branches.manage", { organizationId: org.id });
      return true;
    } catch {
      return false;
    }
  })();
  const canEditDetails = (() => {
    try {
      authorize(actor, "org.update", { organizationId: org.id });
      return true;
    } catch {
      return false;
    }
  })();
  return { ...org, branches: visible, canManageBranches, canEditDetails };
}

/** The owner changes the business's name or contact phone. (The web address stays the same.) */
export async function updateBusinessDetails(actor: Actor, organizationId: string, input: { name: string; phone: string }, requestId: string): Promise<void> {
  authorize(actor, "org.update", { organizationId });
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 120) throw ValidationError("business.name", "Enter the business name.", [{ field: "name", issue: "Enter the business name." }]);
  const phone = normalizePhone(input.phone);
  if (!phone) throw ValidationError("business.phone", "Enter a valid Nigerian phone number, for example 0803 123 4567.", [{ field: "phone", issue: "Not a valid phone number." }]);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [before] = await tx<{ name: string; phone: string | null }[]>`
      select display_name as name, contact_phone_e164 as phone from org.organizations where id = ${organizationId} for update`;
    if (!before) throw NotFoundError("organization");
    await tx`update org.organizations set display_name = ${name}, contact_phone_e164 = ${phone} where id = ${organizationId}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "business.details_updated", resourceType: "organization", resourceId: organizationId, before, after: { name, phone } });
  });
}

export async function addBranch(actor: Actor, organizationId: string, input: BranchInput, requestId: string): Promise<void> {
  authorize(actor, "branches.manage", { organizationId });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [org] = await tx<{ status: string }[]>`select status from org.organizations where id = ${organizationId} for update`;
    if (!org || org.status === "closed" || org.status === "suspended") throw ForbiddenError("organization.not_editable");
    const [vendor] = await tx<{ id: string }[]>`select id from org.vendors where organization_id = ${organizationId}`;
    await assertCityAndPin(tx, input);
    const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`select count(*)::int as n from org.vendor_branches where organization_id = ${organizationId}`;
    if (n >= 50) throw ConflictError("organization.branch_limit", "Contact Dehlivar to add more than 50 branches.");
    let code = slugify(input.branchName, 30);
    const clash = await tx`select 1 from org.vendor_branches where organization_id = ${organizationId} and code = ${code}`;
    if (clash.length > 0) code = `${code.slice(0, 25)}-${n + 1}`;
    const branchId = await insertBranch(tx, organizationId, vendor!.id, input, code);
    await recordAudit(tx, { actorId: actor.userId, organizationId, action: "branch.created", resourceType: "branch", resourceId: branchId, after: { name: input.branchName } });
  });
}

/**
 * Move a branch's map pin (for example when it was set from the wrong place).
 * The new point must still be in the branch's city. The old point is kept in
 * the address's location history; deliveries already booked keep their own copy.
 */
export async function updateBranchLocation(
  actor: Actor,
  organizationId: string,
  branchId: string,
  location: { latitude: number; longitude: number; accuracyM: number | null },
  requestId: string,
): Promise<void> {
  authorize(actor, "branches.manage", { organizationId, branchId });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [branch] = await tx<{ address_id: string; city_id: string; lat: number; lng: number }[]>`
      select address_id, city_id, extensions.st_y(point) as lat, extensions.st_x(point) as lng
      from org.vendor_branches where id = ${branchId} and organization_id = ${organizationId} and is_active for update`;
    if (!branch) throw NotFoundError("branch");
    const point = tx`extensions.st_setsrid(extensions.st_makepoint(${location.longitude}, ${location.latitude}), 4326)`;
    const [near] = await tx<{ ok: boolean }[]>`select geo.is_near_city(${point}, ${branch.city_id}) as ok`;
    if (!near?.ok) {
      throw ValidationError("branch.location_outside_city", "That map location is not in this branch's city. Set the pin at the branch itself.", [
        { field: "latitude", issue: "Location is outside the city." },
      ]);
    }
    await tx`
      insert into geo.locations (address_id, point, source, accuracy_m, captured_by)
      values (${branch.address_id}, ${point}, ${location.accuracyM !== null ? "gps" : "map_pin"}, ${location.accuracyM}, ${actor.userId})`;
    await tx`update org.vendor_branches set point = ${point} where id = ${branchId}`;
    await recordAudit(tx, {
      actorId: actor.userId,
      organizationId,
      action: "branch.location_updated",
      resourceType: "branch",
      resourceId: branchId,
      before: { latitude: branch.lat, longitude: branch.lng },
      after: { latitude: location.latitude, longitude: location.longitude },
    });
  });
}


export type BusinessStaffMember = {
  id: string;
  name: string;
  email: string | null;
  role: "manager" | "branch_manager" | "staff";
  branchId: string | null;
  branchName: string;
  createdAt: Date;
  canWithdraw: boolean;
};

export async function listBusinessStaff(actor: Actor, organizationId: string): Promise<BusinessStaffMember[]> {
  authorize(actor, "members.view", { organizationId });
  const rows = await db()<BusinessStaffMember[]>`
    select m.id, u.display_name as name, u.email::text as email, m.role_code as role,
           s.branch_id as "branchId", coalesce(b.name, 'All branches') as "branchName", m.created_at as "createdAt",
           (m.role_code = 'branch_manager' or exists (
             select 1 from org.member_permission_grants g
             where g.member_id = m.id and g.permission_code = 'settlements.withdraw' and g.revoked_at is null
           )) as "canWithdraw"
    from org.organization_members m
    join identity.users u on u.id = m.user_id
    left join org.member_branch_scopes s on s.member_id = m.id
    left join org.vendor_branches b on b.id = s.branch_id
    where m.organization_id = ${organizationId} and m.status = 'active'
      and (m.role_code = 'manager' and m.all_branches
        or m.role_code in ('branch_manager', 'staff') and not m.all_branches)
    order by case when m.role_code = 'manager' then 0 else 1 end, b.name, u.display_name`;
  return [...rows];
}

/** Add an existing verified account as an all-branch business manager or to one branch. */
export async function addBusinessStaff(
  actor: Actor,
  organizationId: string,
  input: { email: string; role: "manager" | "branch_manager" | "staff"; branchId?: string },
  requestId: string,
): Promise<void> {
  authorize(actor, "members.manage", { organizationId });
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw ValidationError("member.email_invalid", "Enter a valid account email address.");
  }
  if (!["manager", "branch_manager", "staff"].includes(input.role)) {
    throw ValidationError("member.role_invalid", "Choose a business manager, branch manager or staff role.");
  }
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    let branch: { id: string } | undefined;
    if (input.role !== "manager") {
      if (!input.branchId) throw ValidationError("member.branch_required", "Choose a branch for this person.");
      const [found] = await tx<{ id: string }[]>`
        select id from org.vendor_branches
        where id = ${input.branchId} and organization_id = ${organizationId} and is_active for update`;
      if (!found) throw ValidationError("member.branch_invalid", "Choose an active branch belonging to this business.");
      branch = found;
    }
    const [user] = await tx<{ id: string; status: string; email_verified_at: Date | null }[]>`
      select id, status, email_verified_at from identity.users
      where lower(email::text) = ${email} for share`;
    if (!user || user.status !== "active" || !user.email_verified_at) {
      throw ValidationError("member.account_not_ready", "That email must belong to an active, email-verified QuickReach account. Ask the person to create and verify their account first.");
    }
    const [existing] = await tx<{ id: string; role_code: string; status: string }[]>`
      select id, role_code, status from org.organization_members
      where organization_id = ${organizationId} and user_id = ${user.id} for update`;
    if (existing?.status === "active") {
      throw ConflictError("member.already_added", "This person already has an active role in this business.");
    }
    let memberId: string;
    if (existing) {
      if (existing.role_code === "owner") throw ConflictError("member.owner_protected", "A business owner cannot be reassigned as staff.");
      const [updated] = await tx<{ id: string }[]>`
        update org.organization_members
        set role_code = ${input.role}, all_branches = ${input.role === "manager"}, status = 'active', invited_by = ${actor.userId}
        where id = ${existing.id} returning id`;
      memberId = updated!.id;
      await tx`delete from org.member_branch_scopes where member_id = ${memberId}`;
      await tx`update org.member_permission_grants set revoked_at = now() where member_id = ${memberId} and revoked_at is null`;
    } else {
      const [created] = await tx<{ id: string }[]>`
        insert into org.organization_members (organization_id, user_id, role_code, all_branches, status, invited_by)
        values (${organizationId}, ${user.id}, ${input.role}, ${input.role === "manager"}, 'active', ${actor.userId})
        returning id`;
      memberId = created!.id;
    }
    if (branch) await tx`insert into org.member_branch_scopes (member_id, branch_id) values (${memberId}, ${branch.id})`;
    await recordAudit(tx, {
      actorId: actor.userId, organizationId, action: "business.staff_added",
      resourceType: "organization_member", resourceId: memberId,
      after: { email, role: input.role, branchId: branch?.id ?? null },
    });
  });
}

/** Revoke a business manager, branch manager or staff membership without deleting their personal account. */
export async function removeBusinessStaff(actor: Actor, organizationId: string, memberId: string, requestId: string): Promise<void> {
  authorize(actor, "members.manage", { organizationId });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [member] = await tx<{ role_code: string; user_id: string }[]>`
      select role_code, user_id from org.organization_members
      where id = ${memberId} and organization_id = ${organizationId} and status = 'active' for update`;
    if (!member || !["manager", "branch_manager", "staff"].includes(member.role_code)) {
      throw NotFoundError("business team member");
    }
    await tx`update org.organization_members set status = 'removed' where id = ${memberId}`;
    await tx`update org.member_permission_grants set revoked_at = now() where member_id = ${memberId} and revoked_at is null`;
    await recordAudit(tx, {
      actorId: actor.userId, organizationId, action: "business.staff_removed",
      resourceType: "organization_member", resourceId: memberId,
      after: { userId: member.user_id, role: member.role_code },
    });
  });
}

/** Owner-controlled withdrawal access for ordinary branch staff. */
export async function setBusinessStaffWithdrawalPermission(
  actor: Actor,
  organizationId: string,
  memberId: string,
  allowed: boolean,
  requestId: string,
): Promise<void> {
  authorize(actor, "members.manage", { organizationId });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [member] = await tx<{ role_code: string; user_id: string }[]>`
      select role_code, user_id from org.organization_members
      where id = ${memberId} and organization_id = ${organizationId} and status = 'active' for update`;
    if (!member || member.role_code !== "staff") {
      throw NotFoundError("branch staff member");
    }
    if (allowed) {
      await tx`
        insert into org.member_permission_grants (member_id, permission_code, granted_by)
        values
          (${memberId}, 'payments.view', ${actor.userId}),
          (${memberId}, 'settlements.withdraw', ${actor.userId})
        on conflict (member_id, permission_code)
        do update set granted_by = excluded.granted_by, revoked_at = null`;
    } else {
      await tx`
        update org.member_permission_grants
        set revoked_at = now()
        where member_id = ${memberId}
          and permission_code in ('payments.view', 'settlements.withdraw')
          and revoked_at is null`;
    }
    await recordAudit(tx, {
      actorId: actor.userId, organizationId,
      action: "business.staff_withdrawal_permission_updated",
      resourceType: "organization_member", resourceId: memberId,
      after: { userId: member.user_id, canWithdraw: allowed },
    });
  });
}

// ---------------------------------------------------------------- review

export type BusinessApplication = {
  id: string;
  name: string;
  slug: string;
  status: string;
  vendorTypeName: string;
  sellsOnMarketplace: boolean;
  usesLogistics: boolean;
  contactPhone: string | null;
  ownerName: string;
  ownerEmail: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
  reviewNote: string | null;
  branches: { name: string; line1: string; area: string | null; landmark: string | null; city: string; latitude: number; longitude: number }[];
};

export async function listBusinessApplications(actor: Actor, status: "pending_verification" | "reviewed" | "paused", search?: string | null): Promise<BusinessApplication[]> {
  const scope = platformCityScope(actor, "platform.vendors.verify");
  if (scope === "none") throw ForbiddenError("organization.review_forbidden");
  const all = scope === "all";
  const cities = all ? [] : scope;
  const sql = db();
  const q = search?.trim().slice(0, 80) || null;
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;

  const rows = await sql<Omit<BusinessApplication, "branches">[]>`
    select o.id, o.display_name as name, o.slug::text as slug, o.status, t.name as "vendorTypeName",
           v.sells_on_marketplace as "sellsOnMarketplace", v.uses_logistics as "usesLogistics",
           o.contact_phone_e164 as "contactPhone", u.display_name as "ownerName", u.email::text as "ownerEmail",
           o.created_at as "createdAt", o.reviewed_at as "reviewedAt", o.review_note as "reviewNote"
    from org.organizations o
    join org.vendors v on v.organization_id = o.id
    join org.vendor_types t on t.code = v.vendor_type_code
    join identity.users u on u.id = o.created_by
    where o.is_demo = false
      and ${status === "pending_verification" ? sql`o.status = 'pending_verification'` : status === "paused" ? sql`o.status = 'suspended'` : sql`o.status in ('active', 'rejected') and o.reviewed_at is not null`}
      and (${q}::text is null or o.display_name ilike ${like} or o.slug::text ilike ${like} or u.email::text ilike ${like} or u.display_name ilike ${like})
      and (${all} or exists (select 1 from org.vendor_branches b where b.organization_id = o.id and b.city_id = any(${sql.array(cities)}::uuid[])))
    order by ${status === "pending_verification" ? sql`o.created_at asc` : sql`o.reviewed_at desc`}
    limit 100`;
  if (rows.length === 0) return [];

  const branches = await sql<(BusinessApplication["branches"][number] & { organization_id: string })[]>`
    select b.organization_id, b.name, a.line1, a.area, a.landmark, c.name as city,
           extensions.st_y(b.point) as latitude, extensions.st_x(b.point) as longitude
    from org.vendor_branches b
    join geo.addresses a on a.id = b.address_id
    join geo.cities c on c.id = b.city_id
    where b.organization_id = any(${sql.array(rows.map((r) => r.id))}::uuid[])
    order by b.created_at`;
  return rows.map((r) => ({
    ...r,
    branches: branches.filter((b) => b.organization_id === r.id).map(({ organization_id: _o, ...b }) => b),
  }));
}

export async function reviewBusiness(
  actor: Actor,
  organizationId: string,
  decision: { decision: "approve" | "reject"; note: string | null },
  requestId: string,
): Promise<void> {
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [org] = await tx<{ id: string; status: string; city_ids: string[] }[]>`
      select o.id, o.status, array(select b.city_id from org.vendor_branches b where b.organization_id = o.id) as city_ids
      from org.organizations o where o.id = ${organizationId} for update`;
    if (!org) throw NotFoundError("organization");

    // City-limited reviewers may only decide on businesses in their cities.
    const scope = platformCityScope(actor, "platform.vendors.verify");
    const allowed = scope === "all" || (scope !== "none" && org.city_ids.some((c) => scope.includes(c)));
    if (!allowed) throw ForbiddenError("organization.review_forbidden", { organizationId });

    // Two reviewers clicking at once: the second sees it is already decided.
    if (org.status !== "pending_verification") {
      throw ConflictError("organization.already_reviewed", "This business has already been reviewed.");
    }

    if (decision.decision === "approve") {
      await tx`
        update org.organizations
        set status = 'active', verified_at = now(), verified_by = ${actor.userId},
            reviewed_at = now(), reviewed_by = ${actor.userId}, review_note = ${decision.note}
        where id = ${organizationId}`;
      await tx`update org.vendors set status = 'active' where organization_id = ${organizationId}`;
    } else {
      await tx`
        update org.organizations
        set status = 'rejected', reviewed_at = now(), reviewed_by = ${actor.userId}, review_note = ${decision.note}
        where id = ${organizationId}`;
    }
    const action = decision.decision === "approve" ? "organization.approved" : "organization.rejected";
    await recordAudit(tx, { actorId: actor.userId, organizationId, action, resourceType: "organization", resourceId: organizationId, reason: decision.note });
    await emitEvent(tx, { type: action, aggregateType: "organization", aggregateId: organizationId, organizationId, payload: { note: decision.note } });
  });
}

export type VendorTypeOption = { code: string; name: string };

export async function listVendorTypes(): Promise<VendorTypeOption[]> {
  const rows = await db()<VendorTypeOption[]>`select code, name from org.vendor_types where is_active order by name`;
  return [...rows];
}
