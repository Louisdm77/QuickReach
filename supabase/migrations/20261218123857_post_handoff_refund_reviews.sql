-- Audited post-handoff shop-order refunds. Existing cancellation refunds remain unchanged.
create table finance.refund_reviews (
  id uuid primary key default platform.uuid_generate_v7(),
  support_ticket_id uuid not null unique references engagement.support_tickets(id),
  order_id uuid not null references commerce.orders(id),
  payment_intent_id uuid not null references finance.payment_intents(id),
  branch_id uuid not null references org.vendor_branches(id),
  status text not null check (status in ('approved', 'declined')),
  decision_amount_minor bigint,
  cost_bearer text check (cost_bearer in ('business', 'platform')),
  decision_reason text not null check (char_length(decision_reason) between 3 and 500),
  reviewed_by uuid not null references identity.users(id),
  created_at timestamptz not null default now(),
  check (
    (status = 'approved' and decision_amount_minor is not null and decision_amount_minor > 0 and cost_bearer is not null)
    or
    (status = 'declined' and decision_amount_minor is null and cost_bearer is null)
  )
);

alter table finance.refunds
  add column review_id uuid unique references finance.refund_reviews(id),
  add column cost_bearer text,
  add column branch_id uuid references org.vendor_branches(id),
  add constraint refunds_review_cost_check check (
    (review_id is null and cost_bearer is null and branch_id is null)
    or
    (review_id is not null and cost_bearer is not null and cost_bearer in ('business', 'platform')
      and ((cost_bearer = 'business') = (branch_id is not null)))
  );

-- These records contain internal financial decisions; all access stays server-side.
alter table finance.refund_reviews enable row level security;
