-- LOCAL/CI ONLY. Never applied to Supabase.
--
-- Recreates the small part of Supabase that our migrations rely on, so the
-- schema and RLS policies can be tested against plain PostgreSQL + PostGIS:
--   * roles anon, authenticated, service_role (service_role bypasses RLS)
--   * auth.users and auth.uid() reading the JWT subject from request settings
--
-- Tests impersonate a user with:
--   set local role authenticated;
--   select set_config('request.jwt.claims', json_build_object('sub', '<uuid>')::text, true);

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end
$$;

create schema if not exists auth;

-- The columns of Supabase's auth.users that QuickReach reads.
create table if not exists auth.users (
  id uuid primary key,
  email text,
  phone text,
  email_confirmed_at timestamptz,
  phone_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
