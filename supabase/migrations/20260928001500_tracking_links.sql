-- Customer tracking links.
--
-- Each delivery gets an unguessable token (128 random bits). The customer's
-- link /t/<token> shows progress and, while the job is active, where the rider
-- is. The token is the only key to that page, so it is random, unique and
-- never derived from anything else (not the reference, not the id).

alter table logistics.deliveries add column tracking_token text;

update logistics.deliveries
set tracking_token = translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_')
where tracking_token is null;

alter table logistics.deliveries
  alter column tracking_token set default translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'),
  alter column tracking_token set not null,
  add constraint deliveries_tracking_token_format check (tracking_token ~ '^[A-Za-z0-9_-]{20,40}$');

create unique index deliveries_tracking_token_key on logistics.deliveries (tracking_token);
