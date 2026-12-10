-- Mark marketplace orders that the customer is sending as a gift.
alter table commerce.orders
  add column if not exists is_gift boolean not null default false;
