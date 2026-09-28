-- One role per account: an account is QuickReach staff, OR a business member,
-- OR a rider. Never two at once.
--
-- Why: separation of duties (staff must not approve their own business or
-- rider application, or dispatch jobs to themselves), and simpler, clearer
-- screens for everyone. A person who is both needs two accounts.
--
-- Step 1 tidies accounts that already mix roles: staff keep staff access and
-- lose their business memberships and rider records (their businesses are
-- closed and open deliveries cancelled). Step 2 makes the rule permanent.

-- ---------------------------------------------------------------- step 1
-- One statement, so the temporary tables and settings are private to it
-- however the migration runner groups statements.
do $migration$
begin
  create temporary table _staff_users as
    select distinct user_id from identity.platform_role_grants where revoked_at is null;

  -- Businesses whose only active members are staff.
  create temporary table _staff_orgs as
    select o.id from org.organizations o
    where o.status <> 'closed'
      and exists (select 1 from org.organization_members m where m.organization_id = o.id and m.status = 'active'
                  and m.user_id in (select user_id from _staff_users))
      and not exists (select 1 from org.organization_members m where m.organization_id = o.id and m.status = 'active'
                      and m.user_id not in (select user_id from _staff_users));

  create temporary table _staff_drivers as
    select id from fleet.drivers where status <> 'offboarded' and user_id in (select user_id from _staff_users);

  -- Staff accounts that also had a business or rider role (the ones this step changes).
  create temporary table _mixed_users as
    select user_id from _staff_users s
    where exists (select 1 from org.organization_members m where m.user_id = s.user_id and m.status <> 'removed')
       or exists (select 1 from fleet.drivers d where d.user_id = s.user_id and d.status <> 'offboarded');

  perform set_config('app.actor_type', 'system', true), set_config('app.transition_reason', 'account_role_separation', true);

  -- Deliveries of those businesses that no rider has collected yet are cancelled.
  update logistics.delivery_assignments a
  set status = 'cancelled', ended_at = now(), responded_at = coalesce(a.responded_at, now())
  from logistics.deliveries d
  where a.delivery_id = d.id and a.status in ('offered', 'accepted')
    and d.organization_id in (select id from _staff_orgs)
    and d.status in ('pending', 'searching_for_driver', 'assigned', 'at_pickup');

  update logistics.deliveries set status = 'cancelled'
  where organization_id in (select id from _staff_orgs)
    and status in ('pending', 'searching_for_driver', 'assigned', 'at_pickup');

  -- Jobs other businesses gave to a staff member's rider record go back to other riders.
  update logistics.delivery_assignments a
  set status = 'released', ended_at = now(), release_reason = 'rider_account_is_staff'
  from logistics.deliveries d
  where a.delivery_id = d.id and a.status = 'accepted' and d.status in ('assigned', 'at_pickup')
    and a.driver_id in (select id from _staff_drivers);

  update logistics.deliveries set status = 'searching_for_driver', assigned_driver_id = null, assigned_vehicle_id = null
  where status in ('assigned', 'at_pickup') and assigned_driver_id in (select id from _staff_drivers);

  update org.organizations set status = 'closed' where id in (select id from _staff_orgs);
  update org.vendor_branches set is_active = false where organization_id in (select id from _staff_orgs);
  update org.organization_members set status = 'removed'
  where status <> 'removed' and user_id in (select user_id from _staff_users);

  update fleet.driver_availability set state = 'offline', changed_at = now() where driver_id in (select id from _staff_drivers);
  update fleet.drivers set status = 'offboarded' where id in (select id from _staff_drivers);

  insert into platform.audit_log (actor_type, action, resource_type, resource_id, reason, after_state)
  select 'system', 'account.roles_separated', 'user', u.user_id, 'one role per account',
         jsonb_build_object('closedBusinesses', (select count(*) from _staff_orgs), 'offboardedRiderRecords', (select count(*) from _staff_drivers))
  from _mixed_users u;

  perform set_config('app.actor_type', '', true), set_config('app.transition_reason', '', true);
  drop table _staff_users, _staff_orgs, _staff_drivers, _mixed_users;
end
$migration$;

-- ---------------------------------------------------------------- step 2
create or replace function identity.account_role(p_user uuid, p_ignore text default null)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_ignore is distinct from 'staff'
         and exists (select 1 from identity.platform_role_grants g where g.user_id = p_user and g.revoked_at is null) then 'staff'
    when p_ignore is distinct from 'business'
         and exists (select 1 from org.organization_members m where m.user_id = p_user and m.status in ('invited', 'active')) then 'business'
    when p_ignore is distinct from 'rider'
         and exists (select 1 from fleet.drivers d where d.user_id = p_user and d.status not in ('offboarded', 'rejected')) then 'rider'
  end
$$;

comment on function identity.account_role(uuid, text) is
  'The role an account already has (staff, business or rider), ignoring one kind. Null if none.';

create or replace function identity.enforce_one_role()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  kind text := tg_argv[0];
  existing text;
begin
  -- Nested IFs: each table only has its own columns (grants have no status).
  if kind = 'staff' then
    if new.revoked_at is not null then return new; end if;
  elsif kind = 'business' then
    if new.status not in ('invited', 'active') then return new; end if;
  elsif kind = 'rider' then
    if new.status in ('offboarded', 'rejected') then return new; end if;
  end if;

  existing := identity.account_role(new.user_id, kind);
  if existing is not null then
    raise exception 'account % is already a % account and cannot also be a % account', new.user_id, existing, kind
      using errcode = '23514', hint = 'one_role_per_account';
  end if;
  return new;
end
$$;

create trigger platform_role_grants_one_role
  before insert or update of revoked_at, user_id on identity.platform_role_grants
  for each row execute function identity.enforce_one_role('staff');

create trigger organization_members_one_role
  before insert or update of status, user_id on org.organization_members
  for each row execute function identity.enforce_one_role('business');

create trigger drivers_one_role
  before insert or update of status, user_id on fleet.drivers
  for each row execute function identity.enforce_one_role('rider');

grant execute on function identity.account_role(uuid, text) to service_role;
