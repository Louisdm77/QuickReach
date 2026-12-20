-- Refund reviews after pickup for package sends (no shop order), with the
-- option of charging the refund to the rider who carried it.
-- Additive: existing order reviews and refunds keep their meaning and checks.

alter table finance.refund_reviews
  alter column order_id drop not null,
  alter column branch_id drop not null,
  add column delivery_id uuid references logistics.deliveries(id),
  add column driver_id uuid references fleet.drivers(id);

alter table finance.refund_reviews drop constraint refund_reviews_cost_bearer_check;

alter table finance.refund_reviews
  add constraint refund_reviews_cost_bearer_check check (cost_bearer in ('business', 'platform', 'rider')),
  -- Either a shop order (with its branch) or a package send, never both.
  add constraint refund_reviews_subject_check check (
    (order_id is not null and branch_id is not null and delivery_id is null)
    or
    (order_id is null and branch_id is null and delivery_id is not null)
  ),
  -- A business can only bear an order refund; a rider only a send refund, and it names the rider.
  add constraint refund_reviews_bearer_subject_check check (
    (cost_bearer is distinct from 'business' or order_id is not null)
    and (cost_bearer is distinct from 'rider' or (delivery_id is not null and driver_id is not null))
  );

alter table finance.refunds
  add column driver_id uuid references fleet.drivers(id);

alter table finance.refunds drop constraint refunds_review_cost_check;

alter table finance.refunds
  add constraint refunds_review_cost_check check (
    (review_id is null and cost_bearer is null and branch_id is null and driver_id is null)
    or
    (review_id is not null and cost_bearer in ('business', 'platform', 'rider')
      and ((cost_bearer = 'business') = (branch_id is not null))
      and ((cost_bearer = 'rider') = (driver_id is not null)))
  );
