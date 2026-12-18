-- Refund tracking with Paystack: our own reference per attempt (so an unclear answer can be
-- looked up), how many attempts were made, and what Paystack last said. Additive only.
alter table finance.refunds
  add column provider_reference text unique check (provider_reference ~ '^[A-Za-z0-9_-]{8,64}$'),
  add column attempts integer not null default 0 check (attempts >= 0),
  add column last_attempt_at timestamptz,
  add column provider_status text check (char_length(provider_status) <= 40),
  add column failure_reason text check (char_length(failure_reason) <= 500),
  add column provider_checked_at timestamptz;

comment on column finance.refunds.provider_reference is 'Our refund reference sent to Paystack on the latest attempt (rf_<refund id>_<attempt>).';
comment on column finance.refunds.provider_status is 'Refund status as Paystack last reported it (pending, processing, processed, failed, needs-attention), or unconfirmed after no clear answer.';
