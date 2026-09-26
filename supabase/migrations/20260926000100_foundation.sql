-- QuickReach foundation: extensions, schemas, shared helpers, platform tables.
--
-- Conventions (see docs/ARCHITECTURE.md):
--   * UUIDv7 primary keys, generated in the database.
--   * Money is bigint minor units + char(3) currency. Never numeric/float.
--   * Every tenant-owned row carries organization_id for RLS and indexing.
--   * Status fields are text + CHECK; legal transitions are enforced by triggers.
--   * JSONB only for provider payloads and snapshots, never for queried domain fields.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists citext with schema extensions;
create extension if not exists postgis with schema extensions;
create extension if not exists btree_gist with schema extensions;

create schema if not exists platform;
create schema if not exists identity;
create schema if not exists geo;
create schema if not exists org;
create schema if not exists catalog;
create schema if not exists commerce;
create schema if not exists logistics;
create schema if not exists fleet;
create schema if not exists pricing;
create schema if not exists finance;
create schema if not exists engagement;
create schema if not exists authz;

comment on schema platform is 'Cross-cutting infrastructure: outbox, webhooks inbox, idempotency, audit log.';
comment on schema authz is 'Security-definer helper functions used by RLS policies.';

-- ---------------------------------------------------------------------------
-- UUIDv7: time-ordered ids keep B-tree inserts local and indexes compact.
-- ---------------------------------------------------------------------------
create or replace function platform.uuid_generate_v7()
returns uuid
language plpgsql
volatile
set search_path = ''
as $$
declare
  ts_bytes bytea;
  uuid_bytes bytea;
begin
  ts_bytes := substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3);
  uuid_bytes := ts_bytes || extensions.gen_random_bytes(10);
  uuid_bytes := set_byte(uuid_bytes, 6, (b'0111' || get_byte(uuid_bytes, 6)::bit(4))::bit(8)::int);
  uuid_bytes := set_byte(uuid_bytes, 8, (b'10' || get_byte(uuid_bytes, 8)::bit(6))::bit(8)::int);
  return encode(uuid_bytes, 'hex')::uuid;
end
$$;

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function platform.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- Append-only tables (ledger, histories, audit) reject UPDATE and DELETE outright.
create or replace function platform.forbid_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only; % is not allowed', tg_table_schema || '.' || tg_table_name, tg_op
    using errcode = 'P0001';
end
$$;

-- Request-scoped actor context, set by the server inside each transaction:
--   select set_config('app.actor_id', '<uuid>', true);
-- Triggers use it to stamp history rows, so history is written even if a
-- service forgets to, and cannot be forged by the client.
create or replace function platform.current_actor_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(current_setting('app.actor_id', true), '')::uuid
$$;

create or replace function platform.current_actor_type()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('app.actor_type', true), ''), 'system')
$$;

create or replace function platform.current_request_id()
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(current_setting('app.request_id', true), '')
$$;

-- ---------------------------------------------------------------------------
-- Transactional outbox: domain events written in the same transaction as the
-- change they describe. A worker delivers them to handlers (notifications,
-- analytics, outbound webhooks) with retries.
-- ---------------------------------------------------------------------------
create table platform.outbox_events (
  id uuid primary key default platform.uuid_generate_v7(),
  event_type text not null check (event_type ~ '^[a-z_]+\.[a-z_]+$'),
  aggregate_type text not null,
  aggregate_id uuid not null,
  organization_id uuid,
  payload jsonb not null default '{}'::jsonb,
  request_id text,
  occurred_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  processed_at timestamptz
);

create index outbox_events_pending_idx on platform.outbox_events (available_at) where processed_at is null;
create index outbox_events_aggregate_idx on platform.outbox_events (aggregate_type, aggregate_id, occurred_at);

-- Each handler processes each event at most once.
create table platform.outbox_deliveries (
  event_id uuid not null references platform.outbox_events (id) on delete cascade,
  handler text not null,
  processed_at timestamptz not null default now(),
  primary key (event_id, handler)
);

-- ---------------------------------------------------------------------------
-- Inbound webhooks inbox. The unique key drops replays and duplicates before
-- any processing happens. Payloads are stored for audit and reprocessing.
-- ---------------------------------------------------------------------------
create table platform.webhook_events (
  id uuid primary key default platform.uuid_generate_v7(),
  provider text not null check (provider ~ '^[a-z0-9_]+$'),
  provider_event_id text not null,
  event_type text not null,
  signature_verified boolean not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  status text not null default 'received' check (status in ('received', 'processing', 'processed', 'ignored', 'failed')),
  attempts integer not null default 0,
  last_error text,
  processed_at timestamptz,
  constraint webhook_events_provider_event_unique unique (provider, provider_event_id),
  -- Unverified payloads are never stored for processing.
  constraint webhook_events_verified check (signature_verified)
);

create index webhook_events_status_idx on platform.webhook_events (status, received_at) where status in ('received', 'failed');

-- ---------------------------------------------------------------------------
-- Idempotency keys for POSTs that create money movements or deliveries.
-- ---------------------------------------------------------------------------
create table platform.idempotency_keys (
  scope text not null,
  key text not null check (key ~ '^[A-Za-z0-9_-]{16,128}$'),
  request_fingerprint char(64) not null,
  status text not null check (status in ('in_progress', 'completed')),
  response_status integer,
  response_body jsonb,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  primary key (scope, key),
  check (status = 'in_progress' or response_status is not null)
);

create index idempotency_keys_expiry_idx on platform.idempotency_keys (expires_at);

-- ---------------------------------------------------------------------------
-- Audit log: append-only, partitioned by month so it can grow to hundreds of
-- millions of rows and old months can be archived cheaply.
-- ---------------------------------------------------------------------------
create table platform.audit_log (
  id uuid not null default platform.uuid_generate_v7(),
  occurred_at timestamptz not null default now(),
  actor_type text not null check (actor_type in ('user', 'driver', 'api_key', 'system', 'webhook')),
  actor_id uuid,
  organization_id uuid,
  action text not null check (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  resource_type text not null,
  resource_id uuid,
  reason text,
  before_state jsonb,
  after_state jsonb,
  request_id text,
  ip_hash text,
  user_agent text,
  primary key (id, occurred_at)
) partition by range (occurred_at);

create table platform.audit_log_default partition of platform.audit_log default;

create index audit_log_resource_idx on platform.audit_log (resource_type, resource_id, occurred_at desc);
create index audit_log_org_idx on platform.audit_log (organization_id, occurred_at desc);
create index audit_log_actor_idx on platform.audit_log (actor_id, occurred_at desc);

create trigger audit_log_append_only
  before update or delete on platform.audit_log
  for each row execute function platform.forbid_mutation();

-- Creates monthly partitions ahead of time. Run daily by the worker's cron.
create or replace function platform.ensure_monthly_partitions(parent regclass, months_ahead integer default 3)
returns void
language plpgsql
set search_path = ''
as $$
declare
  month_start date;
  partition_name text;
  parent_schema text;
  parent_table text;
begin
  select n.nspname, c.relname into parent_schema, parent_table
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.oid = parent;

  for i in 0..months_ahead loop
    month_start := (date_trunc('month', now()) + make_interval(months => i))::date;
    partition_name := format('%s_%s', parent_table, to_char(month_start, 'YYYYMM'));
    if not exists (
      select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = parent_schema and c.relname = partition_name
    ) then
      execute format(
        'create table %I.%I partition of %I.%I for values from (%L) to (%L)',
        parent_schema, partition_name, parent_schema, parent_table,
        month_start, (month_start + interval '1 month')::date
      );
    end if;
  end loop;
end
$$;

do $$ begin perform platform.ensure_monthly_partitions('platform.audit_log', 3); end $$;

-- ---------------------------------------------------------------------------
-- Feature flags: runtime switches (e.g. enable a city, enable pay-on-delivery).
-- ---------------------------------------------------------------------------
create table platform.feature_flags (
  key text primary key check (key ~ '^[a-z0-9_.]+$'),
  description text not null,
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create trigger feature_flags_updated_at before update on platform.feature_flags
  for each row execute function platform.set_updated_at();
