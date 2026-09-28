-- One role per account: staff, business member or rider, never two at once.
begin;
select plan(8);
select tests.seed();

select throws_ok(
  $$insert into org.organization_members (organization_id, user_id, role_code) values (tests.id('b00'), tests.id('e1'), 'owner')$$,
  '23514', null, 'staff cannot become a business member');

select throws_ok(
  $$insert into fleet.drivers (user_id, home_city_id, status) values (tests.id('e1'), (select id from geo.cities where slug = 'ibadan'), 'pending_verification')$$,
  '23514', null, 'staff cannot become a rider');

select throws_ok(
  $$insert into fleet.drivers (user_id, home_city_id, status) values (tests.id('a1'), (select id from geo.cities where slug = 'ibadan'), 'pending_verification')$$,
  '23514', null, 'a business owner cannot also be a rider');

select throws_ok(
  $$insert into identity.platform_role_grants (user_id, role_code) values (tests.id('d1'), 'ops_agent')$$,
  '23514', null, 'a rider cannot be made staff');

select throws_ok(
  $$insert into org.organization_members (organization_id, user_id, role_code) values (tests.id('b00'), tests.id('d1'), 'staff')$$,
  '23514', null, 'a rider cannot join a business');

-- Leaving a role frees the account for another.
update fleet.drivers set status = 'offboarded' where user_id = tests.id('d2');
select lives_ok(
  $$insert into org.organization_members (organization_id, user_id, role_code) values (tests.id('b00'), tests.id('d2'), 'staff')$$,
  'an offboarded rider can join a business');

update identity.platform_role_grants set revoked_at = now() where user_id = tests.id('f1');
select lives_ok(
  $$insert into org.organization_members (organization_id, user_id, role_code) values (tests.id('b00'), tests.id('f1'), 'staff')$$,
  'former staff can join a business');

select is(identity.account_role(tests.id('a1')), 'business', 'account_role reports the existing role');

select * from finish();
rollback;
