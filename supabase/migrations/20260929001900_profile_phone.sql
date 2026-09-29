-- Profiles: people can now type their phone number on their Account page.
--
-- Until now the profile's phone number was copied from the login (Supabase
-- auth), which has none for email and Google sign-ins, so any login update
-- would have blanked a phone number saved on the profile. From now on the
-- login's phone only replaces the profile's when the login has one.

create or replace function identity.sync_from_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Our sign-up form sends display_name; Google and Apple send full_name or name.
  requested_name text := coalesce(
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), ''),
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'name', '')), '')
  );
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
        -- A phone number saved on the profile stays unless the login itself has one.
        phone_e164 = coalesce(normalized_phone, u.phone_e164),
        phone_verified_at = case when normalized_phone is null then u.phone_verified_at else new.phone_confirmed_at end
    where u.id = new.id
      and (u.email is distinct from nullif(new.email, '')
        or u.email_verified_at is distinct from new.email_confirmed_at
        or (normalized_phone is not null and u.phone_e164 is distinct from normalized_phone)
        or (normalized_phone is not null and u.phone_verified_at is distinct from new.phone_confirmed_at));
  end if;
  return new;
end
$$;

revoke all on function identity.sync_from_auth_user() from public;
