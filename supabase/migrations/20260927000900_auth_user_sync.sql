-- Keep identity.users in step with Supabase Auth.
--
-- Supabase Auth owns credentials (auth.users). QuickReach owns the profile
-- (identity.users). When someone signs up, a profile row is created in the
-- same transaction, so there is never a login without a profile. Email/phone
-- and their verification times follow auth.users; everything else (roles,
-- memberships) is granted separately by the server, never at sign-up.

create or replace function identity.sync_from_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_name text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), '');
  normalized_phone text := case when coalesce(new.phone, '') = '' then null else '+' || ltrim(new.phone, '+') end;
begin
  if tg_op = 'INSERT' then
    insert into identity.users (id, display_name, email, email_verified_at, phone_e164, phone_verified_at)
    values (
      new.id,
      left(coalesce(requested_name, split_part(new.email, '@', 1), 'QuickReach user'), 120),
      nullif(new.email, ''),
      new.email_confirmed_at,
      normalized_phone,
      new.phone_confirmed_at
    )
    on conflict (id) do nothing;
  else
    update identity.users u
    set email = nullif(new.email, ''),
        email_verified_at = new.email_confirmed_at,
        phone_e164 = normalized_phone,
        phone_verified_at = new.phone_confirmed_at
    where u.id = new.id
      and (u.email is distinct from nullif(new.email, '')
        or u.email_verified_at is distinct from new.email_confirmed_at
        or u.phone_e164 is distinct from normalized_phone
        or u.phone_verified_at is distinct from new.phone_confirmed_at);
  end if;
  return new;
end
$$;

revoke all on function identity.sync_from_auth_user() from public;

create trigger quickreach_sync_identity_on_insert
  after insert on auth.users
  for each row execute function identity.sync_from_auth_user();

create trigger quickreach_sync_identity_on_update
  after update of email, email_confirmed_at, phone, phone_confirmed_at on auth.users
  for each row execute function identity.sync_from_auth_user();
