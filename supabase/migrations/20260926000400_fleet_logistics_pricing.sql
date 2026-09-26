-- Fleet (drivers, vehicles), logistics (deliveries, dispatch) and pricing.

-- ===========================================================================
-- FLEET. Driver != User, Driver != Vehicle (constitution section 5).
-- ===========================================================================
create table fleet.drivers (
  id uuid primary key default platform.uuid_generate_v7(),
  user_id uuid not null unique references identity.users (id),
  home_city_id uuid not null references geo.cities (id),
  engagement text not null default 'independent' check (engagement in ('independent', 'employed', 'fleet_partner')),
  status text not null default 'applicant'
    check (status in ('applicant', 'pending_verification', 'active', 'suspended', 'offboarded')),
  verified_at timestamptz,
  verified_by uuid references identity.users (id),
  suspended_reason text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'active' or verified_at is not null),
  check (status <> 'suspended' or suspended_reason is not null)
);

create index drivers_city_status_idx on fleet.drivers (home_city_id, status);
create trigger drivers_updated_at before update on fleet.drivers
  for each row execute function platform.set_updated_at();

-- Identity and vehicle documents live in a PRIVATE storage bucket; only the path is stored.
create table fleet.driver_documents (
  id uuid primary key default platform.uuid_generate_v7(),
  driver_id uuid not null references fleet.drivers (id),
  kind text not null check (kind in ('government_id', 'drivers_license', 'vehicle_registration', 'proof_of_address', 'guarantor_form', 'photo')),
  storage_path text not null check (storage_path !~ '\.\.'),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected', 'expired')),
  expires_on date,
  reviewed_by uuid references identity.users (id),
  reviewed_at timestamptz,
  rejection_reason text,
  submitted_at timestamptz not null default now(),
  check (status <> 'rejected' or rejection_reason is not null),
  check ((status in ('approved', 'rejected')) = (reviewed_at is not null))
);

create index driver_documents_driver_idx on fleet.driver_documents (driver_id, kind);
create index driver_documents_review_queue_idx on fleet.driver_documents (submitted_at) where status = 'submitted';

create table fleet.vehicles (
  id uuid primary key default platform.uuid_generate_v7(),
  type text not null check (type in ('bicycle', 'motorcycle', 'tricycle', 'car', 'van', 'truck')),
  plate_number extensions.citext unique,
  make text,
  model text,
  color text,
  max_size_class text not null default 'medium' check (max_size_class in ('envelope', 'small', 'medium', 'large', 'bulky')),
  has_cold_storage boolean not null default false,
  status text not null default 'pending_verification' check (status in ('pending_verification', 'active', 'retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (type = 'bicycle' or plate_number is not null)
);

create trigger vehicles_updated_at before update on fleet.vehicles
  for each row execute function platform.set_updated_at();

create table fleet.driver_vehicles (
  id uuid primary key default platform.uuid_generate_v7(),
  driver_id uuid not null references fleet.drivers (id),
  vehicle_id uuid not null references fleet.vehicles (id),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  check (ended_at is null or ended_at > started_at)
);

-- A driver uses one vehicle at a time.
create unique index driver_vehicles_one_active_idx on fleet.driver_vehicles (driver_id) where ended_at is null;

create table fleet.driver_availability (
  driver_id uuid primary key references fleet.drivers (id),
  state text not null default 'offline' check (state in ('offline', 'online', 'on_break')),
  city_id uuid references geo.cities (id),
  changed_at timestamptz not null default now()
);

create index driver_availability_online_idx on fleet.driver_availability (city_id) where state = 'online';

-- Latest known position per driver: one row per driver, upserted. The breadcrumb
-- trail is NOT stored row-per-ping in the transactional DB (constitution section 55).
create table fleet.driver_positions (
  driver_id uuid primary key references fleet.drivers (id),
  point extensions.geometry(Point, 4326) not null,
  accuracy_m integer check (accuracy_m >= 0),
  heading_deg smallint check (heading_deg between 0 and 359),
  speed_kmh smallint check (speed_kmh >= 0),
  recorded_at timestamptz not null,
  received_at timestamptz not null default now()
);

create index driver_positions_point_gix on fleet.driver_positions using gist (point);
create index driver_positions_recorded_idx on fleet.driver_positions (recorded_at);

-- ===========================================================================
-- PRICING. Rules are versioned data; a quote stores the rule set it used and
-- a line-by-line breakdown so any charge can be explained later.
-- ===========================================================================
create table pricing.rule_sets (
  id uuid primary key default platform.uuid_generate_v7(),
  city_id uuid not null references geo.cities (id),
  service_area_id uuid references geo.service_areas (id),
  name text not null,
  version integer not null check (version > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  effective_from timestamptz,
  effective_to timestamptz,
  created_by uuid references identity.users (id),
  created_at timestamptz not null default now(),
  unique (city_id, name, version),
  check (status = 'draft' or effective_from is not null),
  check (effective_to is null or effective_to > effective_from)
);

-- At most one active rule set per city and service area at any moment.
alter table pricing.rule_sets add constraint rule_sets_no_overlap
  exclude using gist (
    city_id with =,
    (coalesce(service_area_id, '00000000-0000-0000-0000-000000000000'::uuid)) with =,
    tstzrange(effective_from, effective_to) with &&
  ) where (status = 'active');

create table pricing.rules (
  id uuid primary key default platform.uuid_generate_v7(),
  rule_set_id uuid not null references pricing.rule_sets (id) on delete cascade,
  kind text not null check (kind in (
    'base_fee', 'per_km', 'per_minute', 'zone_surcharge', 'vehicle_multiplier', 'priority_surcharge',
    'time_window_surcharge', 'size_surcharge', 'minimum_charge', 'maximum_charge', 'service_fee', 'small_order_fee'
  )),
  zone_id uuid references geo.zones (id),
  vehicle_type text check (vehicle_type in ('bicycle', 'motorcycle', 'tricycle', 'car', 'van', 'truck')),
  priority text check (priority in ('standard', 'express', 'scheduled')),
  size_class text check (size_class in ('envelope', 'small', 'medium', 'large', 'bulky')),
  amount_minor bigint check (amount_minor >= 0),
  basis_points integer check (basis_points >= 0),
  starts_at_local time,
  ends_at_local time,
  position integer not null default 0,
  -- A rule is either a fixed amount or a rate, never both.
  check (num_nonnulls(amount_minor, basis_points) = 1),
  check ((starts_at_local is null) = (ends_at_local is null))
);

create index rules_rule_set_idx on pricing.rules (rule_set_id, position);

create table pricing.price_quotes (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid references org.organizations (id),
  customer_id uuid references identity.customers (id),
  rule_set_id uuid not null references pricing.rule_sets (id),
  purpose text not null check (purpose in ('order_checkout', 'delivery_request')),
  currency char(3) not null,
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0),
  delivery_fee_minor bigint not null default 0 check (delivery_fee_minor >= 0),
  service_fee_minor bigint not null default 0 check (service_fee_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null check (total_minor >= 0),
  distance_m integer check (distance_m >= 0),
  duration_s integer check (duration_s >= 0),
  -- Immutable snapshot of each rule applied, for explaining the price later.
  breakdown jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  check (total_minor = subtotal_minor - discount_minor + delivery_fee_minor + service_fee_minor + tax_minor),
  check (num_nonnulls(organization_id, customer_id) >= 1)
);

create index price_quotes_expiry_idx on pricing.price_quotes (expires_at) where consumed_at is null;

alter table commerce.orders
  add constraint orders_price_quote_fk foreign key (price_quote_id) references pricing.price_quotes (id);

-- ===========================================================================
-- LOGISTICS. A delivery exists with or without an order (constitution section 7).
-- ===========================================================================
create table logistics.delivery_requests (
  id uuid primary key default platform.uuid_generate_v7(),
  reference text not null unique check (reference ~ '^DR-[2-9A-HJKMNP-Z]{7}$'),
  organization_id uuid not null references org.organizations (id),
  branch_id uuid,
  source text not null check (source in ('whatsapp', 'instagram', 'website', 'pos', 'api', 'phone', 'dashboard', 'other')),
  external_reference_id uuid references commerce.external_order_references (id),
  requested_by_user_id uuid references identity.users (id),
  api_credential_id uuid references identity.api_credentials (id),
  notes text check (char_length(notes) <= 1000),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (branch_id, organization_id) references org.vendor_branches (id, organization_id),
  check (num_nonnulls(requested_by_user_id, api_credential_id) = 1)
);

create index delivery_requests_org_idx on logistics.delivery_requests (organization_id, created_at desc);

create table logistics.delivery_transitions (
  event text not null,
  from_status text not null,
  to_status text not null,
  primary key (event, from_status)
);

create table logistics.deliveries (
  id uuid primary key default platform.uuid_generate_v7(),
  reference text not null unique check (reference ~ '^QD-[2-9A-HJKMNP-Z]{7}$'),
  organization_id uuid not null references org.organizations (id),
  -- Exactly one origin: a marketplace fulfillment or a direct delivery request.
  fulfillment_id uuid,
  delivery_request_id uuid,
  -- Where the rider collects the goods, when it is one of the vendor's branches.
  pickup_branch_id uuid,
  city_id uuid not null references geo.cities (id),
  service_area_id uuid references geo.service_areas (id),
  status text not null default 'pending' check (status in (
    'pending', 'searching_for_driver', 'assigned', 'at_pickup', 'picked_up', 'in_transit',
    'delivered', 'failed', 'returning', 'returned', 'cancelled', 'disputed', 'dispute_resolved'
  )),
  priority text not null default 'standard' check (priority in ('standard', 'express', 'scheduled')),
  required_vehicle_type text check (required_vehicle_type in ('bicycle', 'motorcycle', 'tricycle', 'car', 'van', 'truck')),
  size_class text not null default 'small' check (size_class in ('envelope', 'small', 'medium', 'large', 'bulky')),
  needs_cold_storage boolean not null default false,
  scheduled_for timestamptz,
  pickup_ready_estimate timestamptz,
  assigned_driver_id uuid references fleet.drivers (id),
  assigned_vehicle_id uuid references fleet.vehicles (id),
  -- Codes are stored hashed; the plain codes are shown only to the right party.
  pickup_code_hash text,
  dropoff_code_hash text,
  proof_required text not null default 'otp' check (proof_required in ('otp', 'photo', 'signature', 'any')),
  payer text not null check (payer in ('vendor', 'customer', 'order_prepaid')),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  fee_minor bigint not null check (fee_minor >= 0),
  price_quote_id uuid references pricing.price_quotes (id),
  -- Explainable confidence score (0-100) with its reasons in delivery_confidence_factors.
  confidence_score smallint check (confidence_score between 0 and 100),
  attempt_count smallint not null default 0 check (attempt_count between 0 and 10),
  status_changed_at timestamptz not null default now(),
  delivered_at timestamptz,
  version integer not null default 1,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (fulfillment_id, organization_id) references commerce.fulfillments (id, organization_id),
  foreign key (delivery_request_id, organization_id) references logistics.delivery_requests (id, organization_id),
  foreign key (pickup_branch_id, organization_id) references org.vendor_branches (id, organization_id),
  check (num_nonnulls(fulfillment_id, delivery_request_id) = 1),
  -- Rider presence must match the lifecycle.
  check (status not in ('pending', 'searching_for_driver') or assigned_driver_id is null),
  check (status not in ('assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning', 'delivered', 'returned')
         or assigned_driver_id is not null),
  check ((status = 'delivered') <= (delivered_at is not null)),
  check (priority <> 'scheduled' or scheduled_for is not null)
);

-- One delivery per fulfillment.
create unique index deliveries_fulfillment_unique on logistics.deliveries (fulfillment_id) where fulfillment_id is not null;
create index deliveries_org_created_idx on logistics.deliveries (organization_id, created_at desc);
create index deliveries_branch_status_idx on logistics.deliveries (pickup_branch_id, status) where pickup_branch_id is not null;
create index deliveries_city_status_idx on logistics.deliveries (city_id, status, status_changed_at);
create index deliveries_driver_active_idx on logistics.deliveries (assigned_driver_id, status)
  where status in ('assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning');
create index deliveries_searching_idx on logistics.deliveries (city_id, priority, created_at)
  where status = 'searching_for_driver';

create trigger deliveries_updated_at before update on logistics.deliveries
  for each row execute function platform.set_updated_at();

create table logistics.delivery_stops (
  id uuid primary key default platform.uuid_generate_v7(),
  delivery_id uuid not null,
  organization_id uuid not null,
  kind text not null check (kind in ('pickup', 'dropoff')),
  sequence smallint not null default 1 check (sequence >= 1),
  address_id uuid references geo.addresses (id),
  -- Snapshot of where to go and who to meet, as it was when the job was created.
  line1 text not null,
  area text,
  landmark text,
  building_description text,
  instructions text,
  point extensions.geometry(Point, 4326) not null,
  location_source text not null check (location_source in ('gps', 'map_pin', 'geocode', 'driver_confirmed', 'branch')),
  location_accuracy_m integer check (location_accuracy_m >= 0),
  contact_name text not null,
  contact_phone_e164 text not null check (contact_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  arrived_at timestamptz,
  completed_at timestamptz,
  foreign key (delivery_id, organization_id) references logistics.deliveries (id, organization_id),
  unique (delivery_id, kind, sequence)
);

create index delivery_stops_point_gix on logistics.delivery_stops using gist (point);

create table logistics.delivery_status_history (
  id uuid primary key default platform.uuid_generate_v7(),
  delivery_id uuid not null references logistics.deliveries (id) deferrable initially deferred,
  organization_id uuid not null,
  from_status text,
  to_status text not null,
  event text not null,
  actor_type text not null,
  actor_id uuid,
  reason text,
  request_id text,
  occurred_at timestamptz not null default now()
);

create index delivery_status_history_idx on logistics.delivery_status_history (delivery_id, occurred_at);
create trigger delivery_status_history_append_only before update or delete on logistics.delivery_status_history
  for each row execute function platform.forbid_mutation();

create trigger deliveries_status_transition
  before insert or update of status on logistics.deliveries
  for each row execute function platform.enforce_status_transition(
    'logistics.delivery_transitions', 'logistics.delivery_status_history', 'delivery_id', 'pending'
  );

-- Non-status events: geofence arrivals, call attempts, notes. Carries the
-- client's timestamp too, so offline-queued actions keep their real time.
create table logistics.delivery_events (
  id uuid primary key default platform.uuid_generate_v7(),
  delivery_id uuid not null,
  organization_id uuid not null,
  kind text not null check (kind in ('driver_approaching_pickup', 'driver_approaching_dropoff', 'call_attempt', 'sms_sent', 'note', 'reschedule_requested', 'location_confirmed')),
  point extensions.geometry(Point, 4326),
  client_action_id uuid,
  client_recorded_at timestamptz,
  actor_type text not null,
  actor_id uuid,
  detail text,
  occurred_at timestamptz not null default now(),
  foreign key (delivery_id, organization_id) references logistics.deliveries (id, organization_id),
  -- An offline action replayed twice is stored once.
  unique (client_action_id)
);

create index delivery_events_delivery_idx on logistics.delivery_events (delivery_id, occurred_at);

-- Offers and assignments. Exactly one accepted assignment per delivery, enforced by index.
create table logistics.delivery_assignments (
  id uuid primary key default platform.uuid_generate_v7(),
  delivery_id uuid not null,
  organization_id uuid not null,
  driver_id uuid not null references fleet.drivers (id),
  vehicle_id uuid references fleet.vehicles (id),
  status text not null default 'offered'
    check (status in ('offered', 'accepted', 'declined', 'expired', 'released', 'completed', 'cancelled')),
  offered_at timestamptz not null default now(),
  offer_expires_at timestamptz not null,
  responded_at timestamptz,
  ended_at timestamptz,
  release_reason text,
  dispatch_decision_id uuid,
  foreign key (delivery_id, organization_id) references logistics.deliveries (id, organization_id),
  check (offer_expires_at > offered_at),
  check (status = 'offered' or responded_at is not null)
);

create unique index delivery_assignments_one_accepted on logistics.delivery_assignments (delivery_id) where status = 'accepted';
create unique index delivery_assignments_one_open_offer on logistics.delivery_assignments (delivery_id, driver_id) where status = 'offered';
create index delivery_assignments_driver_idx on logistics.delivery_assignments (driver_id, status, offered_at desc);

-- Every dispatch decision is recorded with its candidates and factor scores,
-- so assignment is auditable and explainable (constitution sections 17 and 18).
create table logistics.dispatch_decisions (
  id uuid primary key default platform.uuid_generate_v7(),
  delivery_id uuid not null references logistics.deliveries (id),
  strategy text not null,
  strategy_version integer not null,
  candidates jsonb not null,
  chosen_driver_id uuid references fleet.drivers (id),
  outcome text not null check (outcome in ('offered', 'no_candidates', 'escalated')),
  decided_at timestamptz not null default now()
);

create index dispatch_decisions_delivery_idx on logistics.dispatch_decisions (delivery_id, decided_at);

alter table logistics.delivery_assignments
  add constraint delivery_assignments_decision_fk foreign key (dispatch_decision_id) references logistics.dispatch_decisions (id);

create table logistics.proof_of_delivery (
  delivery_id uuid primary key,
  organization_id uuid not null,
  method text not null check (method in ('otp', 'photo', 'signature')),
  otp_verified boolean not null default false,
  photo_path text,
  signature_path text,
  recipient_name text,
  point extensions.geometry(Point, 4326),
  client_action_id uuid unique,
  captured_by_driver_id uuid not null references fleet.drivers (id),
  captured_at timestamptz not null default now(),
  foreign key (delivery_id, organization_id) references logistics.deliveries (id, organization_id),
  check (method <> 'otp' or otp_verified),
  check (method <> 'photo' or photo_path is not null),
  check (method <> 'signature' or signature_path is not null)
);

create table logistics.delivery_failures (
  id uuid primary key default platform.uuid_generate_v7(),
  delivery_id uuid not null,
  organization_id uuid not null,
  attempt smallint not null check (attempt >= 1),
  reason text not null check (reason in ('recipient_unreachable', 'recipient_unavailable', 'wrong_address', 'refused', 'unsafe_location', 'vehicle_issue', 'other')),
  details text,
  photo_path text,
  call_attempts smallint not null check (call_attempts >= 0),
  point extensions.geometry(Point, 4326),
  driver_id uuid not null references fleet.drivers (id),
  occurred_at timestamptz not null default now(),
  foreign key (delivery_id, organization_id) references logistics.deliveries (id, organization_id),
  unique (delivery_id, attempt)
);

create table logistics.delivery_confidence_factors (
  delivery_id uuid not null references logistics.deliveries (id),
  factor text not null,
  points smallint not null,
  explanation text not null,
  computed_at timestamptz not null default now(),
  primary key (delivery_id, factor)
);

-- Compressed breadcrumb per delivery, written at milestones (not per GPS ping).
create table logistics.delivery_tracks (
  delivery_id uuid primary key references logistics.deliveries (id),
  encoded_polyline text not null,
  point_count integer not null check (point_count >= 0),
  distance_m integer check (distance_m >= 0),
  updated_at timestamptz not null default now()
);

-- Guards the state machine cannot express: evidence required before a status.
create or replace function logistics.check_delivery_guards()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'delivered' then
      if not exists (select 1 from logistics.proof_of_delivery p where p.delivery_id = new.id) then
        raise exception 'delivery % cannot be delivered without proof of delivery', new.reference using errcode = '23514';
      end if;
      new.delivered_at := coalesce(new.delivered_at, now());
    elsif new.status = 'failed' then
      if not exists (select 1 from logistics.delivery_failures f where f.delivery_id = new.id and f.attempt = new.attempt_count + 1) then
        raise exception 'delivery % cannot fail without a recorded failed attempt', new.reference using errcode = '23514';
      end if;
      new.attempt_count := new.attempt_count + 1;
    elsif new.status = 'assigned' then
      if not exists (
        select 1 from logistics.delivery_assignments a
        where a.delivery_id = new.id and a.status = 'accepted' and a.driver_id = new.assigned_driver_id
      ) then
        raise exception 'delivery % needs an accepted assignment for its driver', new.reference using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end
$$;

-- BEFORE triggers fire in name order; the "zz" prefix makes the guards run
-- after deliveries_status_transition has validated the edge.
create trigger deliveries_zz_guards
  before update of status on logistics.deliveries
  for each row execute function logistics.check_delivery_guards();
