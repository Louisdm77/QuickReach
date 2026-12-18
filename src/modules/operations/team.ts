import "server-only";
import { type Actor, authorize, PLATFORM_ROLES, type PlatformRole } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { AppError, ConflictError, NotFoundError, ValidationError } from "@/platform/errors";

/** What each admin role is for, in plain words (shown when choosing one). */
export const STAFF_ROLE_LABELS: Record<PlatformRole, { name: string; does: string }> = {
  super_admin: { name: "Super admin", does: "Everything, including the admin team, suspending accounts and settings." },
  ops_manager: { name: "Operations manager", does: "Orders, deliveries, riders, businesses, prices, refunds and verification." },
  ops_agent: { name: "Operations agent", does: "Orders and deliveries day to day: assign riders, cancel, update, answer support." },
  finance_admin: { name: "Finance", does: "Money, refunds, rider and business pay, reports." },
  support_agent: { name: "Support", does: "Customer conversations; can see orders and deliveries but not change them." },
  compliance_reviewer: { name: "Verification", does: "Checks rider and business documents and approves or rejects them." },
};

export type StaffGrant = { grantId: string; role: PlatformRole; cityId: string | null; city: string | null; grantedAt: Date; grantedBy: string | null };
export type StaffMember = { userId: string; name: string; email: string | null; phone: string | null; status: string; grants: StaffGrant[] };

const REASON_MIN = 5;
const REASON_MAX = 300;

function cleanReason(input: string): string {
  const reason = input.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw ValidationError("staff.reason_required", `Give a short reason (${REASON_MIN} to ${REASON_MAX} characters).`, [{ field: "reason", issue: "Required." }]);
  }
  return reason;
}

/** Everyone with an active admin role, with each role and the cities it covers. Super admins only. */
export async function listTeam(actor: Actor): Promise<StaffMember[]> {
  authorize(actor, "platform.roles.manage");
  const rows = await db()<{
    user_id: string; name: string; email: string | null; phone: string | null; status: string;
    grant_id: string; role_code: PlatformRole; city_id: string | null; city: string | null; granted_at: Date; granted_by: string | null;
  }[]>`
    select u.id as user_id, u.display_name as name, u.email::text as email, u.phone_e164 as phone, u.status,
           g.id as grant_id, g.role_code, g.city_id, c.name as city, g.granted_at, gb.display_name as granted_by
    from identity.platform_role_grants g
    join identity.users u on u.id = g.user_id
    left join geo.cities c on c.id = g.city_id
    left join identity.users gb on gb.id = g.granted_by
    where g.revoked_at is null
    order by u.display_name, g.granted_at`;
  const people = new Map<string, StaffMember>();
  for (const r of rows) {
    const person = people.get(r.user_id) ?? { userId: r.user_id, name: r.name, email: r.email, phone: r.phone, status: r.status, grants: [] };
    person.grants.push({ grantId: r.grant_id, role: r.role_code, cityId: r.city_id, city: r.city, grantedAt: r.granted_at, grantedBy: r.granted_by });
    people.set(r.user_id, person);
  }
  return [...people.values()];
}

/**
 * Gives an existing account an admin role, for all cities or one. The person
 * signs up first (as a normal account); they then set up an authenticator app
 * the first time they open Admin. Business and rider accounts can't be staff.
 * Super admins only, with a fresh authenticator code; audited.
 */
export async function addStaffRole(
  actor: Actor,
  input: { email: string; role: string; cityId: string | null; reason: string },
  requestId: string,
): Promise<"added" | "restored"> {
  authorize(actor, "platform.roles.manage");
  const reason = cleanReason(input.reason);
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw ValidationError("staff.email", "Enter the email address they signed up with.", [{ field: "email", issue: "Invalid." }]);
  if (!(PLATFORM_ROLES as readonly string[]).includes(input.role)) throw ValidationError("staff.role", "Choose a role.", [{ field: "role", issue: "Invalid." }]);
  const role = input.role as PlatformRole;
  if (role === "super_admin" && input.cityId) throw ValidationError("staff.super_admin_city", "A super admin covers every city.", [{ field: "cityId", issue: "Must be empty." }]);

  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [user] = await tx<{ id: string; status: string; other_role: string | null }[]>`
      select id, status, identity.account_role(id, 'staff') as other_role from identity.users where email = ${email} for update`;
    if (!user) throw new AppError("not_found", "staff.account_not_found", "No account uses that email. Ask them to sign up on Dehlivar first, then add them here.");
    if (user.status !== "active") throw ConflictError("staff.account_inactive", "That account is suspended or deleted. Reinstate it on People first.");
    if (user.other_role) {
      throw ConflictError("staff.other_role", `That is a ${user.other_role} account. Staff need their own account with a different email.`);
    }
    if (input.cityId) {
      const [city] = await tx<{ id: string }[]>`select id from geo.cities where id = ${input.cityId}`;
      if (!city) throw ValidationError("staff.city", "Choose a city.", [{ field: "cityId", issue: "Unknown." }]);
    }
    const [existing] = await tx<{ id: string; revoked_at: Date | null }[]>`
      select id, revoked_at from identity.platform_role_grants
      where user_id = ${user.id} and role_code = ${role} and city_id is not distinct from ${input.cityId}
      for update`;
    if (existing && existing.revoked_at === null) throw ConflictError("staff.already_has_role", "They already have this role.");
    let grantId: string;
    if (existing) {
      await tx`update identity.platform_role_grants set revoked_at = null, granted_by = ${actor.userId}, granted_at = now() where id = ${existing.id}`;
      grantId = existing.id;
    } else {
      const [g] = await tx<{ id: string }[]>`
        insert into identity.platform_role_grants (user_id, role_code, city_id, granted_by)
        values (${user.id}, ${role}, ${input.cityId}, ${actor.userId}) returning id`;
      grantId = g!.id;
    }
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: null, action: "staff.role_granted", resourceType: "user", resourceId: user.id, reason,
      after: { grantId, role, cityId: input.cityId },
    });
    return existing ? "restored" : "added";
  });
}

/**
 * Takes one admin role away. You can't remove your own roles, and the last
 * super admin for all cities can't be removed. Super admins only; audited.
 * The person's account stays; they just lose that access at their next page load.
 */
export async function removeStaffRole(actor: Actor, grantId: string, reasonInput: string, requestId: string): Promise<void> {
  authorize(actor, "platform.roles.manage");
  const reason = cleanReason(reasonInput);
  if (!/^[0-9a-f-]{36}$/i.test(grantId)) throw NotFoundError("staff_role");
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    // Lock every live super-admin grant too, so two admins can't remove the last two at once.
    await tx`select id from identity.platform_role_grants where role_code = 'super_admin' and city_id is null and revoked_at is null for update`;
    const [g] = await tx<{ id: string; user_id: string; role_code: string; city_id: string | null; revoked_at: Date | null }[]>`
      select id, user_id, role_code, city_id, revoked_at from identity.platform_role_grants where id = ${grantId} for update`;
    if (!g || g.revoked_at) throw new AppError("not_found", "staff.role_not_found", "That role was already removed.");
    if (g.user_id === actor.userId) throw ConflictError("staff.self_change", "You can't remove your own admin roles. Ask another super admin.");
    if (g.role_code === "super_admin" && g.city_id === null) {
      const [left] = await tx<{ n: number }[]>`
        select count(distinct g.user_id)::int as n from identity.platform_role_grants g join identity.users u on u.id = g.user_id
        where g.role_code = 'super_admin' and g.city_id is null and g.revoked_at is null and u.status = 'active' and g.id <> ${g.id}`;
      if (left!.n === 0) throw ConflictError("staff.last_super_admin", "This is the last super admin. Add another super admin first.");
    }
    await tx`update identity.platform_role_grants set revoked_at = now() where id = ${g.id}`;
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: null, action: "staff.role_revoked", resourceType: "user", resourceId: g.user_id, reason,
      before: { grantId: g.id, role: g.role_code, cityId: g.city_id },
    });
  });
}
