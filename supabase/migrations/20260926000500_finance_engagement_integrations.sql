-- Payments, double-entry ledger, settlements and payouts; notifications,
-- reviews and support; integrations and outbound webhooks.
--
-- Payment != Settlement (constitution section 5). Payments record what the
-- provider confirmed. The ledger records who owes whom. Settlements are
-- computed from the ledger, never from orders or from the frontend.

-- ===========================================================================
-- PAYMENTS
-- ===========================================================================
create table finance.payment_transitions (
  event text not null,
  from_status text not null,
  to_status text not null,
  primary key (event, from_status)
);

create table finance.payment_intents (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  order_id uuid,
  delivery_id uuid,
  payer_user_id uuid references identity.users (id),
  provider text not null check (provider in ('paystack', 'flutterwave', 'stripe')),
  -- We send our own reference to the provider, so a retried initialisation maps to the same intent.
  provider_reference text not null,
  method text check (method in ('card', 'bank_transfer', 'ussd', 'mobile_money', 'wallet')),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  amount_minor bigint not null check (amount_minor > 0),
  amount_refunded_minor bigint not null default 0 check (amount_refunded_minor >= 0),
  status text not null default 'initiated' check (status in (
    'initiated', 'pending', 'successful', 'failed', 'cancelled', 'partially_refunded', 'refunded', 'disputed'
  )),
  idempotency_key text not null unique,
  checkout_url text,
  expires_at timestamptz not null,
  succeeded_at timestamptz,
  status_changed_at timestamptz not null default now(),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_reference),
  unique (id, organization_id),
  foreign key (order_id, organization_id) references commerce.orders (id, organization_id),
  foreign key (delivery_id, organization_id) references logistics.deliveries (id, organization_id),
  check (num_nonnulls(order_id, delivery_id) = 1),
  check (amount_refunded_minor <= amount_minor),
  check ((status = 'successful') <= (succeeded_at is not null))
);

-- At most one successful (or later) payment per order: double charging is impossible.
create unique index payment_intents_one_paid_per_order on finance.payment_intents (order_id)
  where order_id is not null and status in ('successful', 'partially_refunded', 'refunded', 'disputed');
create unique index payment_intents_one_paid_per_delivery on finance.payment_intents (delivery_id)
  where delivery_id is not null and status in ('successful', 'partially_refunded', 'refunded', 'disputed');
create index payment_intents_org_idx on finance.payment_intents (organization_id, created_at desc);
create index payment_intents_open_idx on finance.payment_intents (expires_at) where status in ('initiated', 'pending');

create trigger payment_intents_updated_at before update on finance.payment_intents
  for each row execute function platform.set_updated_at();

create table finance.payment_status_history (
  id uuid primary key default platform.uuid_generate_v7(),
  payment_intent_id uuid not null references finance.payment_intents (id) deferrable initially deferred,
  organization_id uuid not null,
  from_status text,
  to_status text not null,
  event text not null,
  actor_type text not null,
  actor_id uuid,
  reason text,
  request_id text,
  occurred_at timestamptz not null default now()
);

create index payment_status_history_idx on finance.payment_status_history (payment_intent_id, occurred_at);
create trigger payment_status_history_append_only before update or delete on finance.payment_status_history
  for each row execute function platform.forbid_mutation();

create trigger payment_intents_status_transition
  before insert or update of status on finance.payment_intents
  for each row execute function platform.enforce_status_transition(
    'finance.payment_transitions', 'finance.payment_status_history', 'payment_intent_id', 'initiated'
  );

-- Provider-confirmed money movements. The unique key makes webhook replays harmless.
create table finance.payment_transactions (
  id uuid primary key default platform.uuid_generate_v7(),
  payment_intent_id uuid not null references finance.payment_intents (id),
  provider text not null,
  provider_transaction_id text not null,
  kind text not null check (kind in ('charge', 'refund', 'chargeback')),
  status text not null check (status in ('succeeded', 'failed', 'reversed')),
  currency char(3) not null,
  amount_minor bigint not null check (amount_minor > 0),
  provider_fee_minor bigint not null default 0 check (provider_fee_minor >= 0),
  webhook_event_id uuid references platform.webhook_events (id),
  raw_payload jsonb not null,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  unique (provider, provider_transaction_id, kind)
);

create index payment_transactions_intent_idx on finance.payment_transactions (payment_intent_id);
create trigger payment_transactions_append_only before update or delete on finance.payment_transactions
  for each row execute function platform.forbid_mutation();

create table finance.refunds (
  id uuid primary key default platform.uuid_generate_v7(),
  payment_intent_id uuid not null,
  organization_id uuid not null,
  currency char(3) not null,
  amount_minor bigint not null check (amount_minor > 0),
  reason text not null check (char_length(reason) between 3 and 500),
  status text not null default 'requested' check (status in ('requested', 'processing', 'succeeded', 'failed')),
  idempotency_key text not null unique,
  requested_by uuid not null references identity.users (id),
  provider_refund_id text unique,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (payment_intent_id, organization_id) references finance.payment_intents (id, organization_id)
);

create index refunds_intent_idx on finance.refunds (payment_intent_id);

-- Refunds can never exceed what was paid, even under concurrent requests:
-- the intent row is locked while the running total is checked.
create or replace function finance.check_refund_total()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  paid bigint;
  intent_currency char(3);
  already bigint;
begin
  select amount_minor, currency into paid, intent_currency
  from finance.payment_intents where id = new.payment_intent_id
  for update;

  if new.currency <> intent_currency then
    raise exception 'refund currency % does not match payment currency %', new.currency, intent_currency using errcode = '23514';
  end if;

  select coalesce(sum(amount_minor), 0) into already
  from finance.refunds
  where payment_intent_id = new.payment_intent_id and status <> 'failed' and id <> new.id;

  if already + new.amount_minor > paid then
    raise exception 'refunds (% + %) would exceed the amount paid (%)', already, new.amount_minor, paid using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger refunds_total_check before insert or update of amount_minor, status on finance.refunds
  for each row execute function finance.check_refund_total();

-- ===========================================================================
-- DOUBLE-ENTRY LEDGER
-- Positive amount = debit, negative = credit. Every journal sums to zero per
-- currency (checked at commit). Entries are append-only; corrections are new
-- journals. Balances are maintained in the same transaction.
-- ===========================================================================
create table finance.ledger_accounts (
  id uuid primary key default platform.uuid_generate_v7(),
  owner_type text not null check (owner_type in ('platform', 'organization', 'driver', 'provider', 'customer')),
  owner_id uuid,
  purpose text not null check (purpose ~ '^[a-z_]+$'),
  kind text not null check (kind in ('asset', 'liability', 'revenue', 'expense')),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  constraint ledger_accounts_unique unique nulls not distinct (owner_type, owner_id, purpose, currency),
  -- Platform and payment-provider accounts have no owning row; everyone else does.
  check ((owner_type in ('platform', 'provider')) = (owner_id is null))
);

create table finance.ledger_journals (
  id uuid primary key default platform.uuid_generate_v7(),
  kind text not null check (kind ~ '^[a-z_]+$'),
  reference_type text not null,
  reference_id uuid not null,
  -- The same business event can never be booked twice.
  idempotency_key text not null unique,
  memo text,
  created_by uuid,
  occurred_at timestamptz not null default now()
);

create index ledger_journals_reference_idx on finance.ledger_journals (reference_type, reference_id);
create trigger ledger_journals_append_only before update or delete on finance.ledger_journals
  for each row execute function platform.forbid_mutation();

create table finance.ledger_entries (
  id uuid primary key default platform.uuid_generate_v7(),
  journal_id uuid not null references finance.ledger_journals (id),
  account_id uuid not null references finance.ledger_accounts (id),
  currency char(3) not null,
  amount_minor bigint not null check (amount_minor <> 0),
  created_at timestamptz not null default now()
);

create index ledger_entries_journal_idx on finance.ledger_entries (journal_id);
create index ledger_entries_account_idx on finance.ledger_entries (account_id, created_at);
create trigger ledger_entries_append_only before update or delete on finance.ledger_entries
  for each row execute function platform.forbid_mutation();

create table finance.account_balances (
  account_id uuid primary key references finance.ledger_accounts (id),
  currency char(3) not null,
  balance_minor bigint not null default 0,
  updated_at timestamptz not null default now()
);

create or replace function finance.apply_ledger_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  account_currency char(3);
begin
  select currency into account_currency from finance.ledger_accounts where id = new.account_id;
  if account_currency <> new.currency then
    raise exception 'entry currency % does not match account currency %', new.currency, account_currency using errcode = '23514';
  end if;

  insert into finance.account_balances as b (account_id, currency, balance_minor)
  values (new.account_id, new.currency, new.amount_minor)
  on conflict (account_id) do update
    set balance_minor = b.balance_minor + excluded.balance_minor, updated_at = now();
  return new;
end
$$;

create trigger ledger_entries_apply before insert on finance.ledger_entries
  for each row execute function finance.apply_ledger_entry();

create or replace function finance.check_journal_balanced()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  unbalanced record;
  entry_count integer;
begin
  select count(*) into entry_count from finance.ledger_entries where journal_id = new.journal_id;
  if entry_count < 2 then
    raise exception 'journal % must have at least two entries', new.journal_id using errcode = '23514';
  end if;

  select currency, sum(amount_minor) as total into unbalanced
  from finance.ledger_entries
  where journal_id = new.journal_id
  group by currency
  having sum(amount_minor) <> 0
  limit 1;

  if found then
    raise exception 'journal % is unbalanced in %: off by %', new.journal_id, unbalanced.currency, unbalanced.total
      using errcode = '23514';
  end if;
  return null;
end
$$;

create constraint trigger ledger_entries_balanced
  after insert on finance.ledger_entries
  deferrable initially deferred
  for each row execute function finance.check_journal_balanced();

-- ===========================================================================
-- COMMISSION AGREEMENTS, SETTLEMENTS, PAYOUTS
-- ===========================================================================
create table finance.commission_agreements (
  id uuid primary key default platform.uuid_generate_v7(),
  -- Specific organization, or a default for a vendor type when organization_id is null.
  organization_id uuid references org.organizations (id),
  vendor_type_code text references org.vendor_types (code),
  country_code char(2) not null references geo.countries (code),
  marketplace_commission_bps integer not null check (marketplace_commission_bps between 0 and 10000),
  effective_from timestamptz not null,
  effective_to timestamptz,
  created_by uuid references identity.users (id),
  created_at timestamptz not null default now(),
  check (num_nonnulls(organization_id, vendor_type_code) = 1),
  check (effective_to is null or effective_to > effective_from)
);

create table finance.payout_accounts (
  id uuid primary key default platform.uuid_generate_v7(),
  owner_type text not null check (owner_type in ('organization', 'driver')),
  organization_id uuid references org.organizations (id),
  driver_id uuid references fleet.drivers (id),
  provider text not null,
  -- Only the provider's recipient code and the last four digits are stored, never the full account number.
  provider_recipient_code text not null,
  bank_name text not null,
  account_last4 char(4) not null check (account_last4 ~ '^[0-9]{4}$'),
  account_name text not null,
  verified_at timestamptz,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  check ((owner_type = 'organization') = (organization_id is not null)),
  check ((owner_type = 'driver') = (driver_id is not null)),
  unique (provider, provider_recipient_code)
);

create unique index payout_accounts_one_default_org on finance.payout_accounts (organization_id) where is_default and organization_id is not null;
create unique index payout_accounts_one_default_driver on finance.payout_accounts (driver_id) where is_default and driver_id is not null;

create table finance.settlements (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  currency char(3) not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  gross_sales_minor bigint not null default 0 check (gross_sales_minor >= 0),
  commission_minor bigint not null default 0 check (commission_minor >= 0),
  delivery_charges_minor bigint not null default 0 check (delivery_charges_minor >= 0),
  platform_fees_minor bigint not null default 0 check (platform_fees_minor >= 0),
  refunds_minor bigint not null default 0 check (refunds_minor >= 0),
  adjustments_minor bigint not null default 0,
  net_payable_minor bigint not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'paying', 'paid', 'failed', 'cancelled')),
  approved_by uuid references identity.users (id),
  approved_at timestamptz,
  ledger_journal_id uuid references finance.ledger_journals (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end > period_start),
  check (net_payable_minor = gross_sales_minor - commission_minor - delivery_charges_minor - platform_fees_minor - refunds_minor + adjustments_minor),
  check ((status in ('approved', 'paying', 'paid')) <= (approved_by is not null and approved_at is not null)),
  -- No overlapping periods for the same organization (cancelled runs excluded).
  constraint settlements_no_overlap exclude using gist (
    organization_id with =, currency with =, tstzrange(period_start, period_end) with &&
  ) where (status <> 'cancelled')
);

create index settlements_org_idx on finance.settlements (organization_id, period_end desc);
create trigger settlements_updated_at before update on finance.settlements
  for each row execute function platform.set_updated_at();

create table finance.settlement_lines (
  id uuid primary key default platform.uuid_generate_v7(),
  settlement_id uuid not null references finance.settlements (id),
  kind text not null check (kind in ('sale', 'commission', 'delivery_charge', 'platform_fee', 'refund', 'adjustment')),
  reference_type text not null,
  reference_id uuid not null,
  amount_minor bigint not null,
  description text,
  unique (settlement_id, kind, reference_type, reference_id)
);

create table finance.settlement_adjustments (
  id uuid primary key default platform.uuid_generate_v7(),
  settlement_id uuid not null references finance.settlements (id),
  amount_minor bigint not null check (amount_minor <> 0),
  reason text not null check (char_length(reason) between 10 and 500),
  created_by uuid not null references identity.users (id),
  created_at timestamptz not null default now()
);

create trigger settlement_adjustments_append_only before update or delete on finance.settlement_adjustments
  for each row execute function platform.forbid_mutation();

create table finance.payouts (
  id uuid primary key default platform.uuid_generate_v7(),
  recipient_type text not null check (recipient_type in ('organization', 'driver')),
  organization_id uuid references org.organizations (id),
  driver_id uuid references fleet.drivers (id),
  settlement_id uuid references finance.settlements (id),
  payout_account_id uuid not null references finance.payout_accounts (id),
  currency char(3) not null,
  amount_minor bigint not null check (amount_minor > 0),
  provider text not null,
  provider_transfer_reference text unique,
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in ('pending', 'processing', 'paid', 'failed', 'reversed')),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  check ((recipient_type = 'organization') = (organization_id is not null)),
  check ((recipient_type = 'driver') = (driver_id is not null))
);

-- A settlement is paid out at most once.
create unique index payouts_one_per_settlement on finance.payouts (settlement_id)
  where settlement_id is not null and status in ('pending', 'processing', 'paid');
create trigger payouts_updated_at before update on finance.payouts
  for each row execute function platform.set_updated_at();

-- ===========================================================================
-- NOTIFICATIONS: produced from outbox events, never from UI components.
-- ===========================================================================
create table engagement.notification_templates (
  code text not null check (code ~ '^[a-z_]+(\.[a-z_]+)*$'),
  channel text not null check (channel in ('in_app', 'push', 'email', 'sms', 'whatsapp')),
  locale text not null,
  version integer not null check (version > 0),
  subject text,
  body text not null,
  provider_template_id text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (code, channel, locale, version)
);

create table engagement.notification_preferences (
  user_id uuid not null references identity.users (id),
  category text not null check (category in ('order_updates', 'delivery_updates', 'account_security', 'payments', 'marketing', 'operations')),
  channel text not null check (channel in ('in_app', 'push', 'email', 'sms', 'whatsapp')),
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, category, channel)
);

create table engagement.notifications (
  id uuid primary key default platform.uuid_generate_v7(),
  -- Registered users, or a phone number for recipients of logistics-only deliveries.
  recipient_user_id uuid references identity.users (id),
  recipient_phone_e164 text check (recipient_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  organization_id uuid references org.organizations (id),
  category text not null,
  channel text not null check (channel in ('in_app', 'push', 'email', 'sms', 'whatsapp')),
  template_code text not null,
  locale text not null,
  source_event_id uuid references platform.outbox_events (id),
  variables jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'delivered', 'failed', 'cancelled', 'suppressed')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  provider text,
  provider_message_id text,
  last_error text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  check (num_nonnulls(recipient_user_id, recipient_phone_e164) >= 1),
  -- One event produces at most one message per recipient, channel and template.
  constraint notifications_idempotent unique nulls not distinct (source_event_id, recipient_user_id, recipient_phone_e164, channel, template_code)
);

create index notifications_inbox_idx on engagement.notifications (recipient_user_id, created_at desc) where channel = 'in_app';
create index notifications_queue_idx on engagement.notifications (next_attempt_at) where status in ('queued', 'failed');

-- ===========================================================================
-- REVIEWS AND SUPPORT
-- ===========================================================================
create table engagement.reviews (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  order_id uuid references commerce.orders (id),
  delivery_id uuid references logistics.deliveries (id),
  author_customer_id uuid not null references identity.customers (id),
  target text not null check (target in ('vendor', 'driver')),
  driver_id uuid references fleet.drivers (id),
  rating smallint not null check (rating between 1 and 5),
  comment text check (char_length(comment) <= 2000),
  status text not null default 'published' check (status in ('published', 'hidden')),
  created_at timestamptz not null default now(),
  check (num_nonnulls(order_id, delivery_id) >= 1),
  check ((target = 'driver') = (driver_id is not null)),
  constraint reviews_one_per_target unique nulls not distinct (author_customer_id, order_id, delivery_id, target)
);

create index reviews_org_idx on engagement.reviews (organization_id, created_at desc) where status = 'published';
create index reviews_driver_idx on engagement.reviews (driver_id, created_at desc) where driver_id is not null;

create table engagement.support_tickets (
  id uuid primary key default platform.uuid_generate_v7(),
  reference text not null unique check (reference ~ '^ST-[2-9A-HJKMNP-Z]{7}$'),
  requester_user_id uuid not null references identity.users (id),
  organization_id uuid references org.organizations (id),
  order_id uuid references commerce.orders (id),
  delivery_id uuid references logistics.deliveries (id),
  category text not null check (category in ('order_issue', 'delivery_issue', 'payment_issue', 'account', 'driver_issue', 'vendor_issue', 'other')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'open' check (status in ('open', 'pending_customer', 'pending_internal', 'resolved', 'closed')),
  subject text not null check (char_length(subject) between 3 and 200),
  assigned_to uuid references identity.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index support_tickets_queue_idx on engagement.support_tickets (status, priority, created_at) where status not in ('resolved', 'closed');
create index support_tickets_requester_idx on engagement.support_tickets (requester_user_id, created_at desc);
create trigger support_tickets_updated_at before update on engagement.support_tickets
  for each row execute function platform.set_updated_at();

create table engagement.support_messages (
  id uuid primary key default platform.uuid_generate_v7(),
  ticket_id uuid not null references engagement.support_tickets (id),
  author_user_id uuid references identity.users (id),
  author_role text not null check (author_role in ('requester', 'agent', 'system')),
  body text not null check (char_length(body) between 1 and 5000),
  -- Internal notes are visible to support staff only.
  is_internal boolean not null default false,
  created_at timestamptz not null default now()
);

create index support_messages_ticket_idx on engagement.support_messages (ticket_id, created_at);

-- ===========================================================================
-- INTEGRATIONS AND OUTBOUND WEBHOOKS
-- Secrets are never stored here; `secret_ref` points at the secret store (Supabase Vault).
-- ===========================================================================
create table platform.integrations (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  provider text not null check (provider ~ '^[a-z0-9_]+$'),
  status text not null default 'pending' check (status in ('pending', 'active', 'error', 'disabled')),
  settings jsonb not null default '{}'::jsonb,
  secret_ref text,
  created_by uuid references identity.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider)
);

create trigger integrations_updated_at before update on platform.integrations
  for each row execute function platform.set_updated_at();

create table platform.webhook_endpoints (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  url text not null check (url ~ '^https://'),
  event_types text[] not null check (cardinality(event_types) > 0),
  secret_ref text not null,
  is_active boolean not null default true,
  created_by uuid not null references identity.users (id),
  created_at timestamptz not null default now(),
  disabled_reason text
);

create index webhook_endpoints_org_idx on platform.webhook_endpoints (organization_id) where is_active;

create table platform.webhook_deliveries (
  id uuid primary key default platform.uuid_generate_v7(),
  endpoint_id uuid not null references platform.webhook_endpoints (id),
  event_id uuid not null references platform.outbox_events (id),
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed', 'abandoned')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_response_status integer,
  last_error text,
  created_at timestamptz not null default now(),
  unique (endpoint_id, event_id)
);

create index webhook_deliveries_queue_idx on platform.webhook_deliveries (next_attempt_at) where status in ('pending', 'failed');
