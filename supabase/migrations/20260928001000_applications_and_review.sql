-- Business and rider applications, and their review by QuickReach staff.
--
-- * A business registers itself (status pending_verification) and is approved
--   or rejected by staff with the platform.vendors.verify permission.
-- * A rider applies (status pending_verification) and is approved or rejected
--   by staff with platform.drivers.verify.
-- * Every decision records who made it, when, and a note, and is audited.

-- ---------------------------------------------------------------- businesses
alter table org.organizations drop constraint organizations_status_check;
alter table org.organizations add constraint organizations_status_check
  check (status in ('pending_verification', 'active', 'rejected', 'suspended', 'closed'));

alter table org.organizations
  add column review_note text check (char_length(review_note) <= 1000),
  add column reviewed_at timestamptz,
  add column reviewed_by uuid references identity.users (id),
  add column contact_phone_e164 text check (contact_phone_e164 ~ '^\+[1-9][0-9]{7,14}$');

-- A rejection always carries a reason the business can read.
alter table org.organizations add constraint organizations_rejection_reason
  check (status <> 'rejected' or (review_note is not null and reviewed_at is not null));

create index organizations_review_queue_idx on org.organizations (created_at) where status = 'pending_verification';

-- --------------------------------------------------------------------- riders
alter table fleet.drivers drop constraint drivers_status_check;
alter table fleet.drivers add constraint drivers_status_check
  check (status in ('applicant', 'pending_verification', 'active', 'rejected', 'suspended', 'offboarded'));

alter table fleet.drivers
  add column contact_phone_e164 text check (contact_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  add column review_note text check (char_length(review_note) <= 1000),
  add column reviewed_at timestamptz,
  add column submitted_at timestamptz;

alter table fleet.drivers add constraint drivers_rejection_reason
  check (status <> 'rejected' or (review_note is not null and reviewed_at is not null));
alter table fleet.drivers add constraint drivers_submitted_for_review
  check (status in ('applicant', 'offboarded') or submitted_at is not null or verified_at is not null);

create index drivers_review_queue_idx on fleet.drivers (submitted_at) where status = 'pending_verification';

-- ------------------------------------------------------------------- places
-- True when a point is a plausible location in a city: within `max_km` of its
-- centre. Used to reject branch pins placed in the wrong city or at 0,0.
create or replace function geo.is_near_city(p extensions.geometry, city uuid, max_km numeric default 60)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from geo.cities c
    where c.id = city
      and extensions.st_dwithin(c.center::extensions.geography, p::extensions.geography, max_km * 1000)
  )
$$;

grant execute on function geo.is_near_city(extensions.geometry, uuid, numeric) to service_role;
