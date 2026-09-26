-- Tenant isolation: each actor sees exactly their own data and nothing else.
begin;
select plan(27);
select tests.seed();

-- ---------------------------------------------------------------- owner of A
set local role authenticated;
select tests.act_as('a1');
select results_eq('select reference from commerce.orders order by reference',
  array['QR-AAAAAA2', 'QR-AAAAAA3'], 'owner A sees both of A''s orders and none of B''s');
select is((select count(*)::int from commerce.orders where organization_id = tests.id('b00')), 0,
  'owner A cannot read B''s orders even when asking for them by organization (IDOR)');
select results_eq('select reference from logistics.deliveries', array['QD-AAAAAA2'], 'owner A sees only A''s deliveries');
select is((select count(*)::int from logistics.delivery_stops where delivery_id = tests.id('db1')), 0,
  'owner A cannot see B''s recipient addresses or phone numbers');
select is((select count(*)::int from finance.settlements), 1, 'owner A sees only A''s settlement');
select is((select count(*)::int from finance.payment_intents), 1, 'owner A sees only A''s payments');
select is((select count(*)::int from finance.ledger_entries), 0, 'vendors cannot read the platform ledger');
select is((select count(*)::int from org.organizations), 1, 'owner A sees only their own organization');

-- ------------------------------------------------ staff A, scoped to branch A1
select tests.act_as('a2');
select results_eq('select reference from commerce.orders', array['QR-AAAAAA2'],
  'branch staff see orders of their branch only, not branch A2');
select is((select count(*)::int from org.vendor_branches), 1, 'branch staff see only their branch');
select is((select count(*)::int from finance.settlements), 0, 'staff cannot see settlements');

-- ------------------------------------------------------------- owner of B
select tests.act_as('b1');
select results_eq('select reference from logistics.deliveries', array['QD-BBBBBB2'],
  'owner B sees their logistics-only delivery and none of A''s');
select is((select count(*)::int from commerce.orders where id = tests.id('0001')), 0, 'owner B cannot read A''s order by id');

-- ------------------------------------------------------------------ rider 1
select tests.act_as('d1');
select results_eq('select reference from logistics.deliveries', array['QD-AAAAAA2'], 'rider 1 sees only the job assigned to them');
select is((select count(*)::int from logistics.delivery_stops), 2, 'rider 1 sees the stops of their active job');
select is((select count(*)::int from fleet.driver_positions), 1, 'rider 1 sees only their own position');
select is((select count(*)::int from commerce.orders), 0, 'riders cannot browse orders');

-- ------------------------------------------------------------------ rider 2
select tests.act_as('d2');
select is((select count(*)::int from logistics.deliveries), 0, 'rider 2 sees no jobs that are not theirs');
select is((select count(*)::int from logistics.delivery_stops), 0, 'rider 2 cannot see anyone''s address or phone');

-- --------------------------------------------------------------- customer 1
select tests.act_as('c1');
select results_eq('select reference from commerce.orders', array['QR-AAAAAA2'], 'customer 1 sees only their own order');
select results_eq('select reference from logistics.deliveries', array['QD-AAAAAA2'], 'customer 1 can track only their own delivery');
select is((select count(*)::int from geo.addresses), 1, 'customer 1 sees only their own saved address');
select is((select count(*)::int from fleet.driver_positions), 0, 'customers cannot read raw rider GPS positions');

-- -------------------------------------------------------- ops agent, Ibadan
select tests.act_as('e1');
select is((select count(*)::int from logistics.deliveries), 2, 'Ibadan ops agent sees all Ibadan deliveries');

-- --------------------------------------------------------- ops agent, Lagos
select tests.act_as('e2');
select is((select count(*)::int from logistics.deliveries), 0, 'a Lagos-only ops agent sees no Ibadan deliveries');

-- ---------------------------------------------------------------- finance
select tests.act_as('f1');
select is((select count(*)::int from finance.settlements), 2, 'finance admin sees every settlement');

-- ------------------------------------------------------------ signed out
reset role;
set local role anon;
select throws_ok('select count(*) from commerce.orders', '42501', null, 'signed-out visitors cannot query orders at all');

select * from finish();
rollback;
