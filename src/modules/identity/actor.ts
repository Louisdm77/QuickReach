import type { Actor, OrganizationRole, PlatformRole } from "@/modules/access";
import { ORGANIZATION_ROLES, PERMISSIONS, PLATFORM_ROLES, type Permission } from "@/modules/access";

/** Rows as read from the database for one signed-in user. */
export type ActorRows = {
  userId: string;
  platformGrants: { role_code: string; city_id: string | null }[];
  memberships: { organization_id: string; role_code: string; all_branches: boolean; branch_ids: string[] | null; granted_permissions?: string[] | null }[];
  driverId: string | null;
  customerId: string | null;
};

const isPlatformRole = (r: string): r is PlatformRole => (PLATFORM_ROLES as readonly string[]).includes(r);
const isOrganizationRole = (r: string): r is OrganizationRole => (ORGANIZATION_ROLES as readonly string[]).includes(r);

/**
 * Turn database rows into the Actor used by authorize().
 * Unknown role codes are dropped (fail closed), never guessed.
 */
export function buildActor(rows: ActorRows, mfaVerifiedAt: Date | null): Actor {
  const byRole = new Map<PlatformRole, string[] | null>();
  for (const g of rows.platformGrants) {
    if (!isPlatformRole(g.role_code)) continue;
    const existing = byRole.get(g.role_code);
    if (g.city_id === null || existing === null) {
      byRole.set(g.role_code, null); // an unrestricted grant wins
    } else {
      byRole.set(g.role_code, [...(existing ?? []), g.city_id]);
    }
  }

  return {
    userId: rows.userId,
    platformRoles: [...byRole].map(([role, cityIds]) => ({ role, cityIds })),
    memberships: rows.memberships
      .filter((m) => isOrganizationRole(m.role_code))
      .map((m) => ({
        organizationId: m.organization_id,
        role: m.role_code as OrganizationRole,
        branchIds: m.all_branches ? null : (m.branch_ids ?? []),
        grantedPermissions: (m.granted_permissions ?? []).filter((p): p is Permission => (PERMISSIONS as readonly string[]).includes(p)),
      })),
    driverId: rows.driverId,
    customerId: rows.customerId,
    mfaVerifiedAt,
  };
}

/**
 * When the session last completed a second factor, from the JWT's `amr` claim.
 * Supabase can label a verified one-time-password factor as "otp" as well as
 * the authenticator-specific "totp" value. Only an AAL2 session is considered,
 * so password-only authentication can never satisfy the step-up requirement.
 */
export function mfaVerifiedAtFromClaims(claims: { aal?: unknown; amr?: unknown }): Date | null {
  if (claims.aal !== "aal2" || !Array.isArray(claims.amr)) return null;
  let latest: number | null = null;
  for (const entry of claims.amr as unknown[]) {
    if (entry && typeof entry === "object" && "method" in entry && "timestamp" in entry) {
      const { method, timestamp } = entry as { method: unknown; timestamp: unknown };
      if ((method === "totp" || method === "mfa/totp" || method === "otp") && typeof timestamp === "number" && Number.isFinite(timestamp)) {
        latest = latest === null ? timestamp : Math.max(latest, timestamp);
      }
    }
  }
  return latest === null ? null : new Date(latest * 1000);
}
