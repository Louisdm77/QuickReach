-- Customer cancellation requests after a shop has accepted an order.
-- The branch decides whether preparation has started; Dehlivar support handles disputes.
create table commerce.order_cancellation_requests (
  id uuid primary key default platform.uuid_generate_v7(),
  order_id uuid not null references commerce.orders (id),
  organization_id uuid not null references org.organizations (id),
  branch_id uuid not null references org.vendor_branches (id),
  requester_user_id uuid not null references identity.users (id),
  status text not null default 'pending_business'
    check (status in ('pending_business', 'approved', 'declined')),
  customer_reason text not null check (char_length(customer_reason) between 3 and 300),
  business_reason text check (business_reason is null or char_length(business_reason) between 3 and 300),
  decided_by uuid references identity.users (id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'pending_business' and decided_at is null and decided_by is null)
      or (status <> 'pending_business' and decided_at is not null and decided_by is not null))
);
create unique index order_cancellation_requests_one_pending
  on commerce.order_cancellation_requests (order_id) where status = 'pending_business';
create index order_cancellation_requests_branch_queue
  on commerce.order_cancellation_requests (organization_id, branch_id, created_at desc)
  where status = 'pending_business';
create trigger order_cancellation_requests_updated_at
  before update on commerce.order_cancellation_requests
  for each row execute function platform.set_updated_at();

alter table commerce.order_cancellation_requests enable row level security;
grant select on commerce.order_cancellation_requests to authenticated;
create policy order_cancellation_requests_read
  on commerce.order_cancellation_requests for select to authenticated
  using (authz.can_view_order(order_id));
