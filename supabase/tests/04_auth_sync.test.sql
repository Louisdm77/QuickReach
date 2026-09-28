-- Supabase Auth sign-ups create and maintain the QuickReach profile.
begin;
select plan(8);

insert into auth.users (id, email, raw_user_meta_data)
values ('11111111-1111-4111-8111-111111111111', 'Ada@Example.com', '{"display_name": "  Ada Obi  "}');

select is((select display_name from identity.users where id = '11111111-1111-4111-8111-111111111111'), 'Ada Obi',
  'signing up creates a profile with the chosen name');
select is((select email_verified_at from identity.users where id = '11111111-1111-4111-8111-111111111111'), null,
  'email is unverified until confirmed');

update auth.users set email_confirmed_at = now() where id = '11111111-1111-4111-8111-111111111111';
select isnt((select email_verified_at from identity.users where id = '11111111-1111-4111-8111-111111111111'), null,
  'confirming the email is reflected on the profile');

insert into auth.users (id, email) values ('22222222-2222-4222-8222-222222222222', 'tunde@example.com');
select is((select display_name from identity.users where id = '22222222-2222-4222-8222-222222222222'), 'tunde',
  'a missing name falls back to the email name');

insert into auth.users (id, phone) values ('33333333-3333-4333-8333-333333333333', '2348012345678');
select is((select phone_e164 from identity.users where id = '33333333-3333-4333-8333-333333333333'), '+2348012345678',
  'phone numbers are stored in E.164 format');

select is((select count(*)::int from identity.platform_role_grants
           where user_id in ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')), 0,
  'signing up never grants a platform role');

select is((select count(*)::int from org.organization_members
           where user_id = '11111111-1111-4111-8111-111111111111'), 0,
  'signing up never grants organization access');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values ('44444444-4444-4444-8444-444444444444', 'ngozi@gmail.example', now(), '{"full_name": "Ngozi Eze", "provider_id": "123"}');
select is((select display_name from identity.users where id = '44444444-4444-4444-8444-444444444444'), 'Ngozi Eze',
  'Google and Apple sign-ups use the name the provider sends');

select * from finish();
rollback;
