-- TEST FIXTURES (local/CI only). Two vendors, staff, riders, customers and
-- platform staff, with orders and deliveries on both sides, so every test can
-- prove that one tenant cannot see another's data.
--
-- Ids are fixed so tests read clearly:
--   users   ...0a1 owner A   ...0a2 staff A (branch A1 only)   ...0b1 owner B
--           ...0d1 rider 1   ...0d2 rider 2   ...0c1 customer 1   ...0c2 customer 2
--           ...0e1 ops agent (Ibadan only)   ...0e2 ops agent (Lagos only)   ...0f1 finance admin
--   orgs    ...a00 org A   ...b00 org B

create schema if not exists tests;
grant usage on schema tests to anon, authenticated;
alter default privileges in schema tests grant execute on functions to anon, authenticated;

create or replace function tests.id(suffix text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(suffix, 12, '0'))::uuid
$$;

create or replace function tests.act_as(user_suffix text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', tests.id(user_suffix), 'role', 'authenticated')::text, true);
end
$$;

create or replace function tests.seed() returns void language plpgsql as $$
declare
  ibadan uuid := (select id from geo.cities where slug = 'ibadan');
  lagos uuid;
  pt extensions.geometry := extensions.st_setsrid(extensions.st_makepoint(3.90, 7.40), 4326);
begin
  insert into geo.regions (country_code, code, name) values ('NG', 'LA', 'Lagos State');
  insert into geo.cities (region_id, slug, name, time_zone, center)
    select id, 'lagos', 'Lagos', 'Africa/Lagos', extensions.st_setsrid(extensions.st_makepoint(3.38, 6.52), 4326)
    from geo.regions where code = 'LA'
    returning id into lagos;

  -- Signing up in Supabase Auth creates the QuickReach profile automatically.
  insert into auth.users (id, phone, phone_confirmed_at, raw_user_meta_data)
    select tests.id(s), '23480000000' || lpad(ord::text, 2, '0'), now(), jsonb_build_object('display_name', 'User ' || s)
    from unnest(array['a1','a2','b1','d1','d2','c1','c2','e1','e2','f1']) with ordinality as t(s, ord);

  insert into identity.platform_role_grants (user_id, role_code, city_id) values
    (tests.id('e1'), 'ops_agent', ibadan),
    (tests.id('e2'), 'ops_agent', lagos),
    (tests.id('f1'), 'finance_admin', null);

  insert into identity.customers (id, user_id) values (tests.id('c01'), tests.id('c1')), (tests.id('c02'), tests.id('c2'));

  -- Organizations, vendors, branches
  insert into org.organizations (id, slug, display_name, country_code, status, verified_at, created_by) values
    (tests.id('a00'), 'amala-spot', 'Amala Spot', 'NG', 'active', now(), tests.id('a1')),
    (tests.id('b00'), 'bodija-pharmacy', 'Bodija Pharmacy', 'NG', 'active', now(), tests.id('b1'));
  insert into org.vendors (id, organization_id, vendor_type_code, sells_on_marketplace, uses_logistics, status) values
    (tests.id('a01'), tests.id('a00'), 'restaurant', true, true, 'active'),
    (tests.id('b01'), tests.id('b00'), 'pharmacy', false, true, 'active');

  insert into geo.addresses (id, organization_id, line1, landmark, city_id) values
    (tests.id('ad1'), tests.id('a00'), '12 Ring Road', 'Opposite Challenge bus stop', ibadan),
    (tests.id('ad2'), tests.id('a00'), '4 Bodija Market Road', 'Behind the market', ibadan),
    (tests.id('bd1'), tests.id('b00'), '1 Awolowo Avenue', 'Near UCH gate', ibadan);
  insert into geo.addresses (id, owner_user_id, line1, landmark, city_id) values
    (tests.id('cd1'), tests.id('c1'), 'Flat 3, Agbowo', 'Blue gate after the mosque', ibadan),
    (tests.id('cd2'), tests.id('c2'), '7 Oluyole Estate', null, ibadan);

  insert into org.vendor_branches (id, organization_id, vendor_id, name, code, address_id, point, city_id, accepts_orders) values
    (tests.id('ab1'), tests.id('a00'), tests.id('a01'), 'Ring Road', 'ring-road', tests.id('ad1'), pt, ibadan, true),
    (tests.id('ab2'), tests.id('a00'), tests.id('a01'), 'Bodija', 'bodija', tests.id('ad2'), pt, ibadan, true),
    (tests.id('bb1'), tests.id('b00'), tests.id('b01'), 'UCH', 'uch', tests.id('bd1'), pt, ibadan, true);

  insert into org.organization_members (id, organization_id, user_id, role_code, all_branches) values
    (tests.id('ee01'), tests.id('a00'), tests.id('a1'), 'owner', true),
    (tests.id('ee02'), tests.id('a00'), tests.id('a2'), 'staff', false),
    (tests.id('ee03'), tests.id('b00'), tests.id('b1'), 'owner', true);
  insert into org.member_branch_scopes (member_id, branch_id) values (tests.id('ee02'), tests.id('ab1'));

  -- Riders
  insert into fleet.drivers (id, user_id, home_city_id, status, verified_at, profile_photo_path) values
    (tests.id('dd01'), tests.id('d1'), ibadan, 'active', now(), tests.id('dd01')::text || '/profile-fixture.jpg'),
    (tests.id('dd02'), tests.id('d2'), ibadan, 'active', now(), tests.id('dd02')::text || '/profile-fixture.jpg');
  insert into fleet.driver_positions (driver_id, point, recorded_at) values
    (tests.id('dd01'), pt, now()), (tests.id('dd02'), pt, now());

  -- Marketplace orders: customer 1 at branch A1, an external order at branch A2, customer 2 at org B.
  insert into commerce.orders (id, reference, organization_id, vendor_id, branch_id, customer_id, channel, fulfillment_method,
                               currency, subtotal_minor, delivery_fee_minor, total_minor, delivery_address_id, recipient_name, recipient_phone_e164) values
    (tests.id('0001'), 'QR-AAAAAA2', tests.id('a00'), tests.id('a01'), tests.id('ab1'), tests.id('c01'), 'marketplace', 'delivery', 'NGN', 500000, 100000, 600000, tests.id('cd1'), 'User c1', '+2348000000006'),
    (tests.id('0002'), 'QR-AAAAAA3', tests.id('a00'), tests.id('a01'), tests.id('ab2'), null, 'external', 'pickup', 'NGN', 250000, 0, 250000, null, null, null),
    (tests.id('0003'), 'QR-BBBBBB2', tests.id('b00'), tests.id('b01'), tests.id('bb1'), tests.id('c02'), 'marketplace', 'delivery', 'NGN', 300000, 80000, 380000, tests.id('cd2'), 'User c2', '+2348000000007');

  insert into commerce.fulfillments (id, order_id, organization_id, branch_id) values
    (tests.id('f01'), tests.id('0001'), tests.id('a00'), tests.id('ab1'));

  -- Delivery A: marketplace order o1, walked to "assigned" to rider 1.
  insert into logistics.deliveries (id, reference, organization_id, fulfillment_id, pickup_branch_id, city_id, payer, currency, fee_minor) values
    (tests.id('da1'), 'QD-AAAAAA2', tests.id('a00'), tests.id('f01'), tests.id('ab1'), ibadan, 'order_prepaid', 'NGN', 100000);
  insert into logistics.delivery_stops (delivery_id, organization_id, kind, line1, point, location_source, contact_name, contact_phone_e164) values
    (tests.id('da1'), tests.id('a00'), 'pickup', '12 Ring Road', pt, 'branch', 'Amala Spot', '+2348000000001'),
    (tests.id('da1'), tests.id('a00'), 'dropoff', 'Flat 3, Agbowo', pt, 'map_pin', 'Customer One', '+2348000000006');
  update logistics.deliveries set status = 'searching_for_driver' where id = tests.id('da1');
  insert into logistics.delivery_assignments (delivery_id, organization_id, driver_id, status, offer_expires_at, responded_at) values
    (tests.id('da1'), tests.id('a00'), tests.id('dd01'), 'accepted', now() + interval '30 seconds', now());
  update logistics.deliveries set status = 'assigned', assigned_driver_id = tests.id('dd01') where id = tests.id('da1');

  -- Delivery B: logistics-only request from org B (a WhatsApp order), still searching for a rider.
  insert into logistics.delivery_requests (id, reference, organization_id, branch_id, source, requested_by_user_id) values
    (tests.id('bdd1'), 'DR-BBBBBB2', tests.id('b00'), tests.id('bb1'), 'whatsapp', tests.id('b1'));
  insert into logistics.deliveries (id, reference, organization_id, delivery_request_id, pickup_branch_id, city_id, payer, currency, fee_minor) values
    (tests.id('db1'), 'QD-BBBBBB2', tests.id('b00'), tests.id('bdd1'), tests.id('bb1'), ibadan, 'vendor', 'NGN', 80000);
  insert into logistics.delivery_stops (delivery_id, organization_id, kind, line1, point, location_source, contact_name, contact_phone_e164) values
    (tests.id('db1'), tests.id('b00'), 'dropoff', 'Mokola roundabout', pt, 'geocode', 'WhatsApp Buyer', '+2348099999999');
  update logistics.deliveries set status = 'searching_for_driver' where id = tests.id('db1');

  -- Payments and settlements
  insert into finance.payment_intents (id, organization_id, order_id, payer_user_id, provider, provider_reference, currency, amount_minor, idempotency_key, expires_at) values
    (tests.id('fa01'), tests.id('a00'), tests.id('0001'), tests.id('c1'), 'paystack', 'ref-o1', 'NGN', 600000, 'idem-o1-aaaaaaaaaaaa', now() + interval '15 minutes'),
    (tests.id('fa03'), tests.id('b00'), tests.id('0003'), tests.id('c2'), 'paystack', 'ref-o3', 'NGN', 380000, 'idem-o3-bbbbbbbbbbbb', now() + interval '15 minutes');
  insert into finance.settlements (organization_id, currency, period_start, period_end, gross_sales_minor, commission_minor, net_payable_minor) values
    (tests.id('a00'), 'NGN', '2026-09-01', '2026-09-08', 1000000, 100000, 900000),
    (tests.id('b00'), 'NGN', '2026-09-01', '2026-09-08', 500000, 50000, 450000);
end
$$;
