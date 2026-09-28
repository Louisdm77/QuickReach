-- Data integrity rules that hold no matter what the application does.
begin;
select plan(24);
select tests.seed();

-- ------------------------------------------------------------------ orders
select throws_ok(
  $$insert into commerce.orders (reference, organization_id, vendor_id, branch_id, customer_id, channel, fulfillment_method, currency, subtotal_minor, total_minor, delivery_address_id, recipient_name, recipient_phone_e164)
    values ('QR-CCCCCC2', tests.id('a00'), tests.id('a01'), tests.id('ab1'), tests.id('c01'), 'marketplace', 'delivery', 'NGN', 500000, 1, tests.id('cd1'), 'X', '+2348000000006')$$,
  '23514', null, 'an order whose total does not add up is rejected (price manipulation)');

select throws_ok(
  $$insert into commerce.orders (reference, organization_id, vendor_id, branch_id, customer_id, channel, fulfillment_method, currency, subtotal_minor, total_minor, delivery_address_id, recipient_name, recipient_phone_e164)
    values ('QR-CCCCCC3', tests.id('a00'), tests.id('a01'), tests.id('bb1'), tests.id('c01'), 'marketplace', 'delivery', 'NGN', 100, 100, tests.id('cd1'), 'X', '+2348000000006')$$,
  '23503', null, 'an order cannot point at another organization''s branch');

select throws_ok(
  $$update commerce.orders set status = 'fulfilled' where id = tests.id('0001')$$,
  '23514', null, 'an order cannot jump from pending to fulfilled');

select set_config('app.actor_id', tests.id('a1')::text, true);
select set_config('app.actor_type', 'user', true);
update commerce.orders set status = 'confirmed' where id = tests.id('0001');
select results_eq(
  $$select from_status, to_status, event, actor_id from commerce.order_status_history where order_id = tests.id('0001') order by from_status nulls first$$,
  $$values (null::text, 'pending'::text, 'create'::text, null::uuid), ('pending', 'confirmed', 'confirm', tests.id('a1'))$$,
  'every status change is recorded with who made it');

select throws_ok($$delete from commerce.order_status_history$$, 'P0001', null, 'status history cannot be deleted');

select throws_ok(
  $$insert into commerce.orders (reference, organization_id, vendor_id, branch_id, channel, fulfillment_method, currency, subtotal_minor, total_minor, status)
    values ('QR-CCCCCC4', tests.id('a00'), tests.id('a01'), tests.id('ab1'), 'manual', 'pickup', 'NGN', 100, 100, 'fulfilled')$$,
  '23514', null, 'orders must be created in pending');

-- -------------------------------------------------------------- deliveries
select throws_ok(
  $$update logistics.deliveries set status = 'picked_up' where id = tests.id('db1')$$,
  '23514', null, 'a delivery cannot be picked up before a rider is assigned');

select throws_ok(
  $$update logistics.deliveries set status = 'assigned', assigned_driver_id = tests.id('dd02') where id = tests.id('db1')$$,
  '23514', null, 'a rider cannot be put on a job without an accepted offer');

select throws_ok(
  $$insert into logistics.delivery_assignments (delivery_id, organization_id, driver_id, status, offer_expires_at, responded_at)
    values (tests.id('da1'), tests.id('a00'), tests.id('dd02'), 'accepted', now() + interval '1 minute', now())$$,
  '23505', null, 'two riders can never both hold the same job');

update logistics.deliveries set status = 'picked_up' where id = tests.id('da1');
update logistics.deliveries set status = 'in_transit' where id = tests.id('da1');
select throws_ok(
  $$update logistics.deliveries set status = 'delivered' where id = tests.id('da1')$$,
  '23514', null, 'a delivery cannot be completed without proof of delivery');

select throws_ok(
  $$insert into logistics.proof_of_delivery (delivery_id, organization_id, method, otp_verified, captured_by_driver_id)
    values (tests.id('da1'), tests.id('a00'), 'otp', false, tests.id('dd01'))$$,
  '23514', null, 'OTP proof must actually be verified');

insert into logistics.proof_of_delivery (delivery_id, organization_id, method, otp_verified, captured_by_driver_id, client_action_id)
  values (tests.id('da1'), tests.id('a00'), 'otp', true, tests.id('dd01'), tests.id('ca1'));
update logistics.deliveries set status = 'delivered' where id = tests.id('da1');
select is((select delivered_at is not null from logistics.deliveries where id = tests.id('da1')), true, 'delivered deliveries get a delivery time');

select throws_ok(
  $$insert into logistics.proof_of_delivery (delivery_id, organization_id, method, otp_verified, captured_by_driver_id, client_action_id)
    values (tests.id('da1'), tests.id('a00'), 'otp', true, tests.id('dd01'), tests.id('ca2'))$$,
  '23505', null, 'a delivery can only be completed once (retried completion is rejected)');

select throws_ok(
  $$update logistics.deliveries set status = 'cancelled' where id = tests.id('da1')$$,
  '23514', null, 'a delivered job cannot be cancelled');

-- ----------------------------------------------------------------- payments
update finance.payment_intents set status = 'successful', succeeded_at = now() where id = tests.id('fa01');
select throws_ok(
  $$insert into finance.payment_intents (organization_id, order_id, provider, provider_reference, currency, amount_minor, idempotency_key, expires_at, status)
    values (tests.id('a00'), tests.id('0001'), 'paystack', 'ref-o1-forged', 'NGN', 600000, 'idem-o1-forged-success', now(), 'successful')$$,
  '23514', null, 'a payment cannot be created already marked successful');

insert into finance.payment_intents (id, organization_id, order_id, provider, provider_reference, currency, amount_minor, idempotency_key, expires_at)
  values (tests.id('fa1b'), tests.id('a00'), tests.id('0001'), 'paystack', 'ref-o1-again', 'NGN', 600000, 'idem-o1-second-attempt', now());
select throws_ok(
  $$update finance.payment_intents set status = 'successful', succeeded_at = now() where id = tests.id('fa1b')$$,
  '23505', null, 'an order can never be successfully charged twice');

insert into finance.refunds (payment_intent_id, organization_id, currency, amount_minor, reason, idempotency_key, requested_by)
  values (tests.id('fa01'), tests.id('a00'), 'NGN', 400000, 'Missing item', 'refund-1-aaaaaaaaaaaa', tests.id('a1'));
select throws_ok(
  $$insert into finance.refunds (payment_intent_id, organization_id, currency, amount_minor, reason, idempotency_key, requested_by)
    values (tests.id('fa01'), tests.id('a00'), 'NGN', 300000, 'Second refund', 'refund-2-aaaaaaaaaaaa', tests.id('a1'))$$,
  '23514', null, 'refunds can never exceed the amount paid');

select throws_ok(
  $$insert into platform.webhook_events (provider, provider_event_id, event_type, signature_verified, payload)
    values ('paystack', 'evt_1', 'charge.success', true, '{}'), ('paystack', 'evt_1', 'charge.success', true, '{}')$$,
  '23505', null, 'a replayed webhook event is rejected');

select throws_ok(
  $$insert into platform.webhook_events (provider, provider_event_id, event_type, signature_verified, payload)
    values ('paystack', 'evt_2', 'charge.success', false, '{}')$$,
  '23514', null, 'unverified webhooks are never stored for processing');

-- ------------------------------------------------------------------- ledger
insert into finance.ledger_accounts (id, owner_type, owner_id, purpose, kind, currency) values
  (tests.id('1a01'), 'provider', null, 'paystack_clearing', 'asset', 'NGN'),
  (tests.id('1a02'), 'organization', tests.id('a00'), 'vendor_payable', 'liability', 'NGN'),
  (tests.id('1a03'), 'platform', null, 'commission_revenue', 'revenue', 'NGN');
select throws_ok(
  $$insert into finance.ledger_accounts (owner_type, owner_id, purpose, kind, currency) values ('platform', tests.id('a00'), 'x', 'asset', 'NGN')$$,
  '23514', null, 'platform accounts have no owner id');

insert into finance.ledger_journals (id, kind, reference_type, reference_id, idempotency_key)
  values (tests.id('1b01'), 'order_payment', 'order', tests.id('0001'), 'journal-o1-payment');
insert into finance.ledger_entries (journal_id, account_id, currency, amount_minor) values
  (tests.id('1b01'), tests.id('1a01'), 'NGN', 600000),
  (tests.id('1b01'), tests.id('1a02'), 'NGN', -540000),
  (tests.id('1b01'), tests.id('1a03'), 'NGN', -60000);
set constraints finance.ledger_entries_balanced immediate;
select is((select balance_minor from finance.account_balances where account_id = tests.id('1a02')), -540000::bigint,
  'balances update in the same transaction as the entries');

savepoint unbalanced;
insert into finance.ledger_journals (id, kind, reference_type, reference_id, idempotency_key)
  values (tests.id('1b02'), 'adjustment', 'order', tests.id('0001'), 'journal-o1-bad');
select throws_ok(
  $$insert into finance.ledger_entries (journal_id, account_id, currency, amount_minor) values
      (tests.id('1b02'), tests.id('1a01'), 'NGN', 1000), (tests.id('1b02'), tests.id('1a02'), 'NGN', -999)$$,
  '23514', null, 'an unbalanced journal is rejected (money cannot appear or vanish)');
rollback to savepoint unbalanced;

select throws_ok(
  $$insert into finance.ledger_journals (kind, reference_type, reference_id, idempotency_key)
    values ('order_payment', 'order', tests.id('0001'), 'journal-o1-payment')$$,
  '23505', null, 'the same business event cannot be booked twice');

select throws_ok($$update finance.ledger_entries set amount_minor = 1$$, 'P0001', null, 'ledger entries are append-only');

select * from finish();
rollback;
