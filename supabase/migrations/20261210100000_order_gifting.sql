-- Mark marketplace orders that the customer is sending as a gift.
alter table commerce.orders
  add column is_gift boolean not null default false;
