-- A provider can confirm a shop-order payment after the shop has cancelled
-- the unpaid order. Record the verified charge without reviving the order so
-- the existing full-refund workflow can return the customer's money.
insert into finance.payment_transitions (event, from_status, to_status)
values ('late_succeed', 'cancelled', 'successful')
on conflict (event, from_status) do nothing;
