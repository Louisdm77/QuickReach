-- This exact change was applied to production a second time on 13 Dec (version 20261213124110).
-- The file mirrors that so the repo's history matches the live database. It is safe to run twice.

-- Allow a customer profile and a business membership to coexist for one login.
-- Platform staff and rider roles remain mutually exclusive with both.

create or replace function identity.enforce_one_role()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  kind text := tg_argv[0];
  existing text;
begin
  if kind = 'staff' then
    if new.revoked_at is not null then return new; end if;
  elsif kind = 'business' then
    if new.status not in ('invited', 'active') then return new; end if;
  elsif kind = 'rider' then
    if new.status in ('offboarded', 'rejected') then return new; end if;
  elsif kind = 'customer' then
    -- The customer row is a profile marker; an existing marker is idempotent.
    if exists (select 1 from identity.customers c where c.user_id = new.user_id) then
      return new;
    end if;
  end if;

  if kind = 'business' then
    -- Ignore the customer marker, but still reject staff, rider, or another business role.
    existing := identity.account_role(new.user_id, 'customer');
  elsif kind = 'customer' then
    -- Ignore a business membership, but still reject staff, rider, or conflicting roles.
    existing := identity.account_role(new.user_id, 'business');
  else
    existing := identity.account_role(new.user_id, kind);
  end if;

  if existing is not null then
    raise exception 'account % is already a % account and cannot also be a % account', new.user_id, existing, kind
      using errcode = '23514', hint = 'one_role_per_account';
  end if;
  return new;
end
$$;

comment on function identity.enforce_one_role() is
  'Enforces exclusive operating roles while allowing a customer profile to coexist with a business membership.';
