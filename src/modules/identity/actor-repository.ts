import "server-only";
import { accountLookup } from "./account-lookup";
import type { ActorRows } from "./actor";

/** Everything that decides what a user may do, read fresh from the database. */
export async function loadActorRows(userId: string): Promise<ActorRows> {
  const [grants, memberships, driver, customer] = await accountLookup("actor", (sql) => Promise.all([
    sql<{ role_code: string; city_id: string | null }[]>`
      select role_code, city_id from identity.platform_role_grants
      where user_id = ${userId} and revoked_at is null`,
    sql<{ organization_id: string; role_code: string; all_branches: boolean; branch_ids: string[] | null; granted_permissions: string[] | null }[]>`
      select m.organization_id, m.role_code, m.all_branches,
             array_remove(array_agg(distinct s.branch_id), null) as branch_ids,
             array_remove(array_agg(distinct g.permission_code), null) as granted_permissions
      from org.organization_members m
      left join org.member_branch_scopes s on s.member_id = m.id
      left join org.member_permission_grants g on g.member_id = m.id and g.revoked_at is null
      where m.user_id = ${userId} and m.status = 'active'
      group by m.id`,
    sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${userId} and status <> 'offboarded'`,
    sql<{ id: string }[]>`select id from identity.customers where user_id = ${userId}`,
  ]));
  return {
    userId,
    platformGrants: [...grants],
    memberships: [...memberships],
    driverId: driver[0]?.id ?? null,
    customerId: customer[0]?.id ?? null,
  };
}
