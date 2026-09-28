-- Individuals sending packages, and riders/businesses withdrawing to their bank.
--
-- 1. Personal sends: a customer account books a delivery from one place to
--    another (for example to a friend). These deliveries belong to one
--    QuickReach-owned organization ("Personal delivery", created by the app on
--    first use) and record which customer sent them.
-- 2. Withdrawals: bank accounts are checked with Paystack and saved as a
--    Paystack transfer recipient (only the last 4 digits of the account number
--    are kept); a withdrawal is a Paystack transfer.

-- 1. Personal sends -----------------------------------------------------------

alter table logistics.delivery_requests
  add column sender_customer_id uuid references identity.customers (id);

create index delivery_requests_sender_idx on logistics.delivery_requests (sender_customer_id, created_at desc)
  where sender_customer_id is not null;

alter table logistics.delivery_requests drop constraint delivery_requests_source_check;
alter table logistics.delivery_requests add constraint delivery_requests_source_check
  check (source in ('whatsapp', 'instagram', 'website', 'pos', 'api', 'phone', 'dashboard', 'personal', 'other'));

-- A personal send always names its sender.
alter table logistics.delivery_requests add constraint delivery_requests_personal_sender
  check ((source = 'personal') = (sender_customer_id is not null));

-- Customers can read their own sends (the app checks this too; RLS is the backstop).
create policy delivery_requests_sender_read on logistics.delivery_requests
  for select to authenticated
  using (sender_customer_id in (select c.id from identity.customers c where c.user_id = auth.uid()));

-- 2. Withdrawals --------------------------------------------------------------

alter table finance.payout_accounts add column bank_code text check (bank_code ~ '^[0-9A-Za-z]{2,12}$');
alter table finance.payouts add column provider_transfer_code text;

create index payouts_open_idx on finance.payouts (status) where status in ('pending', 'processing');
