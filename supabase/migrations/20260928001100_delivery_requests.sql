-- Delivery requests from businesses: quotes, handover codes, one delivery per quote.

-- A quote records exactly what was priced (branch, drop-off pin, size, priority),
-- so a delivery can only be created for the thing the business was shown.
alter table pricing.price_quotes
  add column input_fingerprint char(64),
  add column pickup_branch_id uuid references org.vendor_branches (id);

-- One delivery per quote: a double-tapped "Confirm" can never create two jobs.
create unique index deliveries_one_per_quote on logistics.deliveries (price_quote_id) where price_quote_id is not null;

-- Handover codes. The pickup code is shown to the business (given to the rider
-- at collection); the drop-off code is given to the recipient (told to the
-- rider at the door). Short codes cannot be protected by hashing, so they are
-- kept server-side only (no client access at all) and protected by attempt limits.
create table logistics.delivery_codes (
  delivery_id uuid primary key references logistics.deliveries (id) on delete cascade,
  pickup_code char(4) not null check (pickup_code ~ '^[0-9]{4}$'),
  dropoff_code char(4) not null check (dropoff_code ~ '^[0-9]{4}$'),
  pickup_attempts smallint not null default 0 check (pickup_attempts >= 0),
  dropoff_attempts smallint not null default 0 check (dropoff_attempts >= 0),
  created_at timestamptz not null default now(),
  check (pickup_code <> dropoff_code)
);

alter table logistics.delivery_codes enable row level security;
revoke all on logistics.delivery_codes from anon, authenticated;
grant all on logistics.delivery_codes to service_role;

-- What the recipient must be told and paid, visible to the business.
alter table logistics.delivery_requests
  add column package_description text check (char_length(package_description) <= 200);
