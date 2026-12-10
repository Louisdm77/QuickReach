-- Branch-owned earnings, bank recipients, and individually protected withdrawals.
-- This migration intentionally does not move existing organization-level balances:
-- those remain visible to the business owner as legacy balances. New fulfilments
-- are credited to their order's branch by the application code.

-- Ledger accounts can now be owned by a physical branch.
alter table finance.ledger_accounts
  drop constraint ledger_accounts_owner_type_check;
alter table finance.ledger_accounts
  add constraint ledger_accounts_owner_type_check
  check (owner_type in ('platform', 'organization', 'branch', 'driver', 'provider', 'customer'));

-- A branch has its own Paystack recipient, separate from the organization's recipient.
alter table finance.payout_accounts
  add column branch_id uuid;

alter table finance.payout_accounts
  drop constraint payout_accounts_owner_type_check,
  drop constraint payout_accounts_check,
  drop constraint payout_accounts_check1;

alter table finance.payout_accounts
  add constraint payout_accounts_owner_type_check
    check (owner_type in ('organization', 'branch', 'driver')),
  add constraint payout_accounts_organization_check
    check ((owner_type in ('organization', 'branch')) = (organization_id is not null)),
  add constraint payout_accounts_driver_check
    check ((owner_type = 'driver') = (driver_id is not null)),
  add constraint payout_accounts_branch_check
    check ((owner_type = 'branch') = (branch_id is not null)),
  add constraint payout_accounts_branch_org_fkey
    foreign key (branch_id, organization_id)
    references org.vendor_branches (id, organization_id);

create unique index payout_accounts_one_default_branch
  on finance.payout_accounts (branch_id)
  where is_default and branch_id is not null;

-- A branch payout records both the tenant and the exact branch it belongs to.
alter table finance.payouts
  add column branch_id uuid;

alter table finance.payouts
  drop constraint payouts_recipient_type_check,
  drop constraint payouts_check,
  drop constraint payouts_check1;

alter table finance.payouts
  add constraint payouts_recipient_type_check
    check (recipient_type in ('organization', 'branch', 'driver')),
  add constraint payouts_organization_check
    check ((recipient_type in ('organization', 'branch')) = (organization_id is not null)),
  add constraint payouts_driver_check
    check ((recipient_type = 'driver') = (driver_id is not null)),
  add constraint payouts_branch_check
    check ((recipient_type = 'branch') = (branch_id is not null)),
  add constraint payouts_branch_org_fkey
    foreign key (branch_id, organization_id)
    references org.vendor_branches (id, organization_id);

-- Keep a payout from being attached to another owner's bank recipient.
create or replace function finance.check_payout_recipient_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  recipient record;
begin
  if new.provider = 'manual' then return new; end if;

  select owner_type, organization_id, branch_id, driver_id
    into recipient
    from finance.payout_accounts
    where id = new.payout_account_id;

  if not found then
    raise exception 'payout bank recipient does not exist'
      using errcode = '23503';
  end if;
  if recipient.owner_type <> new.recipient_type
    or recipient.organization_id is distinct from new.organization_id
    or recipient.branch_id is distinct from new.branch_id
    or recipient.driver_id is distinct from new.driver_id then
    raise exception 'payout bank recipient does not belong to the payout owner'
      using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger payouts_recipient_owner_check
  before insert or update of recipient_type, organization_id, branch_id, driver_id, payout_account_id
  on finance.payouts
  for each row execute function finance.check_payout_recipient_owner();

-- Private per-user withdrawal PIN material. Only a salted scrypt hash is stored.
create table finance.withdrawal_pins (
  user_id uuid primary key references identity.users (id) on delete restrict,
  pin_hash bytea not null,
  pin_salt bytea not null,
  failed_attempts smallint not null default 0 check (failed_attempts between 0 and 5),
  locked_until timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger withdrawal_pins_updated_at
  before update on finance.withdrawal_pins
  for each row execute function platform.set_updated_at();

-- Owner-controlled exceptions: staff can be granted both visibility and
-- withdrawal permission for their own assigned branch. Branch managers get
-- these permissions from their role and do not need a per-member override.
create table org.member_permission_grants (
  member_id uuid not null references org.organization_members (id) on delete cascade,
  permission_code text not null references identity.permissions (code),
  granted_by uuid not null references identity.users (id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (member_id, permission_code),
  check (permission_code in ('payments.view', 'settlements.withdraw'))
);

create index member_permission_grants_active_idx
  on org.member_permission_grants (member_id, permission_code)
  where revoked_at is null;

-- Keep the permission catalog and database role grants in sync.
insert into identity.permissions (code) values
  ('payout_accounts.manage'),
  ('settlements.withdraw')
on conflict (code) do nothing;

insert into identity.role_permissions (role_code, permission_code) values
  ('branch_manager', 'payments.view'),
  ('branch_manager', 'payout_accounts.manage'),
  ('branch_manager', 'settlements.withdraw')
on conflict do nothing;

-- New private tables are inaccessible to browser roles. All writes and reads
-- go through server-side services after authorization.
alter table finance.withdrawal_pins enable row level security;
alter table org.member_permission_grants enable row level security;
