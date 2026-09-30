-- Ratings and reviews, and shop extras.
--
-- 1. Reviews can also be written by a business about the rider on one of its
--    own deliveries (until now only customers could write reviews). Exactly
--    one author: a customer or a business.
-- 2. Shops: opening hours per day, and products can be marked sold out.
--    (Product options such as sizes use the existing product variants, which
--    already have a name and their own price.)

alter table engagement.reviews
  alter column author_customer_id drop not null,
  add column author_organization_id uuid references org.organizations (id),
  add constraint reviews_one_author check (num_nonnulls(author_customer_id, author_organization_id) = 1),
  drop constraint reviews_one_per_target,
  add constraint reviews_one_per_target unique nulls not distinct (author_customer_id, author_organization_id, order_id, delivery_id, target);

create index reviews_author_customer_idx on engagement.reviews (author_customer_id, created_at desc) where author_customer_id is not null;

-- Shop opening hours (Africa/Lagos local time). No rows = no set hours (open whenever the shop is switched on).
create table org.shop_hours (
  organization_id uuid not null references org.organizations (id),
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday
  opens_at time not null,
  closes_at time not null check (closes_at > opens_at),
  primary key (organization_id, weekday)
);
alter table org.shop_hours enable row level security;
create policy shop_hours_read on org.shop_hours for select to authenticated using (true);

alter table catalog.products add column sold_out boolean not null default false;

-- 4. Public profile links for riders (/r/<code>): a short random code, so the
--    link doesn't reveal internal ids. Customers scan it to check a rider is
--    real and active.
alter table fleet.drivers add column public_code text unique
  check (public_code ~ '^[a-z0-9]{10}$')
  default substr(lower(translate(encode(extensions.gen_random_bytes(12), 'base64'), '+/=', 'xyz')), 1, 10);
