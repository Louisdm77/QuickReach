-- Distributed application rate limits for expensive authenticated actions.
-- Counters are shared across Vercel instances through Postgres.
create table platform.rate_limit_buckets (
  scope text not null check (scope ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  subject_id uuid not null,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count > 0),
  expires_at timestamptz not null,
  primary key (scope, subject_id)
);

create index rate_limit_buckets_expiry_idx
  on platform.rate_limit_buckets (expires_at);

alter table platform.rate_limit_buckets enable row level security;
revoke all on platform.rate_limit_buckets from anon, authenticated;
grant all on platform.rate_limit_buckets to service_role;
