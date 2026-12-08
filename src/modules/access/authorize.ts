import { AppError, ForbiddenError } from "@/platform/errors";
import {
  CUSTOMER_PERMISSIONS,
  DRIVER_PERMISSIONS,
  ORGANIZATION_ROLE_PERMISSIONS,
  type OrganizationRole,
  type Permission,
  PLATFORM_ROLE_PERMISSIONS,
  type PlatformRole,
  STEP_UP_PERMISSIONS,
} from "./permissions";

/**
 * Who is acting. Built on the server from the verified session and database
 * membership rows, never from anything the client sends (constitution section 37).
 */
export type Actor = {
  userId: string;
  platformRoles: readonly { role: PlatformRole; cityIds: readonly string[] | null }[];
  memberships: readonly { organizationId: string; role: OrganizationRole; branchIds: readonly string[] | null; grantedPermissions?: readonly Permission[] }[];
  driverId: string | null;
  customerId: string | null;
  /** When the session last completed MFA, if ever. */
  mfaVerifiedAt: Date | null;
};

/**
 * What is being acted on, loaded from the database by the service before the check.
 * Only facts the server read itself go here.
 */
export type ResourceScope = {
  organizationId?: string;
  branchId?: string | null;
  cityId?: string | null;
  customerId?: string | null;
  assignedDriverId?: string | null;
};

export type Decision = { allowed: true; via: "platform" | "organization" | "driver" | "customer" } | { allowed: false; reason: string };

export const STEP_UP_MAX_AGE_MS = 15 * 60 * 1000;

function viaPlatform(actor: Actor, permission: Permission, resource: ResourceScope): boolean {
  return actor.platformRoles.some(({ role, cityIds }) => {
    if (!PLATFORM_ROLE_PERMISSIONS[role].includes(permission)) return false;
    if (cityIds === null) return true;
    // City-limited staff may only act on resources known to be in their cities.
    return resource.cityId != null && cityIds.includes(resource.cityId);
  });
}

function viaOrganization(actor: Actor, permission: Permission, resource: ResourceScope): boolean {
  if (!resource.organizationId) return false;
  const membership = actor.memberships.find((m) => m.organizationId === resource.organizationId);
  if (!membership) return false;
  if (!ORGANIZATION_ROLE_PERMISSIONS[membership.role].includes(permission) && !membership.grantedPermissions?.includes(permission)) return false;
  if (membership.branchIds === null) return true;
  // Branch-scoped members only touch resources that belong to one of their branches.
  return resource.branchId != null && membership.branchIds.includes(resource.branchId);
}

function viaDriver(actor: Actor, permission: Permission, resource: ResourceScope): boolean {
  if (!actor.driverId || !DRIVER_PERMISSIONS.includes(permission)) return false;
  // Self-service permissions with no specific resource (e.g. viewing the job board).
  if (resource.assignedDriverId === undefined) return permission.startsWith("driver.");
  return resource.assignedDriverId === actor.driverId;
}

function viaCustomer(actor: Actor, permission: Permission, resource: ResourceScope): boolean {
  if (!actor.customerId || !CUSTOMER_PERMISSIONS.includes(permission)) return false;
  if (resource.customerId === undefined) return true;
  return resource.customerId === actor.customerId;
}

export function decide(actor: Actor, permission: Permission, resource: ResourceScope = {}, now: Date = new Date()): Decision {
  const allowedVia = viaPlatform(actor, permission, resource)
    ? "platform"
    : viaOrganization(actor, permission, resource)
      ? "organization"
      : viaDriver(actor, permission, resource)
        ? "driver"
        : viaCustomer(actor, permission, resource)
          ? "customer"
          : null;

  if (!allowedVia) return { allowed: false, reason: "no_grant" };

  if (STEP_UP_PERMISSIONS.includes(permission)) {
    const fresh = actor.mfaVerifiedAt !== null && now.getTime() - actor.mfaVerifiedAt.getTime() <= STEP_UP_MAX_AGE_MS;
    if (!fresh) return { allowed: false, reason: "step_up_required" };
  }
  return { allowed: true, via: allowedVia };
}

/**
 * The one authorization gate every domain service calls before acting.
 * Throws a generic forbidden error; the specific reason goes to logs only.
 */
export function authorize(actor: Actor, permission: Permission, resource: ResourceScope = {}, now: Date = new Date()): void {
  const decision = decide(actor, permission, resource, now);
  if (!decision.allowed) {
    const context = { permission, reason: decision.reason, userId: actor.userId };
    if (decision.reason === "step_up_required") {
      throw new AppError("forbidden", "auth.step_up_required", "For your security, confirm your authenticator code again, then try once more.", { context });
    }
    throw ForbiddenError("auth.forbidden", context);
  }
}

/**
 * For list and report screens: which cities a staff member may see for a
 * permission. `"all"` = every city, a list = only those cities, `"none"` = no access.
 * Organization, driver and customer access is resolved per resource instead.
 */
export function platformCityScope(actor: Actor, permission: Permission): "all" | "none" | string[] {
  const cities = new Set<string>();
  for (const { role, cityIds } of actor.platformRoles) {
    if (!PLATFORM_ROLE_PERMISSIONS[role].includes(permission)) continue;
    if (cityIds === null) return "all";
    for (const c of cityIds) cities.add(c);
  }
  return cities.size > 0 ? [...cities] : "none";
}
