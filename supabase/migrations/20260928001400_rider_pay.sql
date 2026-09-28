-- Rider pay.
--
-- Riders earn a share of each delivery fee (set per city with the prices,
-- 80% to start). The rider's pay is copied onto the delivery when it is
-- requested, so later price changes never change what a rider was promised.
-- Earnings go into the double-entry ledger when a delivery is completed;
-- payouts take them out again.

alter table pricing.rule_sets
  add column rider_share_bps integer not null default 8000 check (rider_share_bps between 0 and 10000);

comment on column pricing.rule_sets.rider_share_bps is 'Share of the delivery fee paid to the rider, in basis points (8000 = 80%).';

alter table logistics.deliveries
  add column rider_pay_minor bigint check (rider_pay_minor >= 0);
alter table logistics.deliveries
  add constraint deliveries_rider_pay_within_fee check (rider_pay_minor is null or rider_pay_minor <= fee_minor);

-- Deliveries requested before this change: 80%, rounded half up to the kobo.
update logistics.deliveries set rider_pay_minor = (fee_minor * 8000 + 5000) / 10000 where rider_pay_minor is null;

-- During the pilot, admins pay riders outside the app (bank transfer) and
-- record it here. Such payouts have no provider account yet.
alter table finance.payouts alter column payout_account_id drop not null;
alter table finance.payouts
  add constraint payouts_account_unless_manual check (provider = 'manual' or payout_account_id is not null),
  add column note text check (char_length(note) <= 300),
  add column recorded_by uuid references identity.users (id);

create index payouts_driver_idx on finance.payouts (driver_id, created_at desc) where driver_id is not null;
