-- Identity, geography and organizations.
--
-- A User is only a login. Being a customer, a vendor staff member or a driver
-- are separate profiles that point at the user (constitution section 5).

-- ===========================================================================
-- IDENTITY
-- ===========================================================================
create table identity.users (
  id uuid primary key references auth.users (id) on delete restrict,
  display_name text not null check (char_length(display_name) between 1 and 120),
  phone_e164 text unique check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  phone_verified_at timestamptz,
  email extensions.citext unique,
  email_verified_at timestamptz,
  locale text not null default 'en-NG' check (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  status text not null default 'active' check (status in ('active', 'suspended', 'deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (phone_e164 is not null or email is not null)
);

create trigger users_updated_at before update on identity.users
  for each row execute function platform.set_updated_at();

-- Permission catalog and role definitions. Seeded from src/modules/access by a
-- generated migration; a test fails the build if they drift apart.
create table identity.permissions (
  code text primary key check (code ~ '^[a-z_]+(\.[a-z_]+)+$'),
  description text
);

create table identity.roles (
  code text primary key check (code ~ '^[a-z_]+$'),
  scope text not null check (scope in ('platform', 'organization', 'driver', 'customer')),
  name text not null
);

create table identity.role_permissions (
  role_code text not null references identity.roles (code) on delete cascade,
  permission_code text not null references identity.permissions (code) on delete cascade,
  primary key (role_code, permission_code)
);

create table identity.step_up_permissions (
  permission_code text primary key references identity.permissions (code) on delete cascade
);

-- ===========================================================================
-- GEOGRAPHY: Country > Region > City > Service area > Zone.
-- Launching a city is data, not code (constitution sections 1 and 62).
-- ===========================================================================
create table geo.countries (
  code char(2) primary key check (code ~ '^[A-Z]{2}$'),
  name text not null,
  currency_code char(3) not null check (currency_code ~ '^[A-Z]{3}$'),
  phone_country_code text not null check (phone_country_code ~ '^\+[1-9][0-9]{0,3}$'),
  default_locale text not null,
  is_active boolean not null default false
);

create table geo.regions (
  id uuid primary key default platform.uuid_generate_v7(),
  country_code char(2) not null references geo.countries (code),
  code text not null,
  name text not null,
  unique (country_code, code)
);

create table geo.cities (
  id uuid primary key default platform.uuid_generate_v7(),
  region_id uuid not null references geo.regions (id),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  time_zone text not null,
  status text not null default 'planned' check (status in ('planned', 'pilot', 'live', 'paused')),
  center extensions.geometry(Point, 4326) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index cities_region_idx on geo.cities (region_id);
create trigger cities_updated_at before update on geo.cities
  for each row execute function platform.set_updated_at();

create table geo.service_areas (
  id uuid primary key default platform.uuid_generate_v7(),
  city_id uuid not null references geo.cities (id),
  name text not null,
  boundary extensions.geometry(MultiPolygon, 4326) not null check (extensions.st_isvalid(boundary)),
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (city_id, name)
);

create index service_areas_boundary_gix on geo.service_areas using gist (boundary);
create trigger service_areas_updated_at before update on geo.service_areas
  for each row execute function platform.set_updated_at();

create table geo.zones (
  id uuid primary key default platform.uuid_generate_v7(),
  service_area_id uuid not null references geo.service_areas (id),
  code text not null check (code ~ '^[a-z0-9-]+$'),
  name text not null,
  boundary extensions.geometry(MultiPolygon, 4326) not null check (extensions.st_isvalid(boundary)),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (service_area_id, code)
);

create index zones_boundary_gix on geo.zones using gist (boundary);
create trigger zones_updated_at before update on geo.zones
  for each row execute function platform.set_updated_at();

-- The active service area and zone that cover a point, if any.
create or replace function geo.locate(p extensions.geometry)
returns table (city_id uuid, service_area_id uuid, zone_id uuid)
language sql
stable
set search_path = ''
as $$
  select sa.city_id, sa.id, z.id
  from geo.service_areas sa
  left join geo.zones z
    on z.service_area_id = sa.id and z.is_active and extensions.st_covers(z.boundary, p)
  where sa.is_active and extensions.st_covers(sa.boundary, p)
  order by z.id nulls last
  limit 1
$$;

-- ===========================================================================
-- ORGANIZATIONS AND VENDORS
-- Organization = tenant and billing entity. Vendor = its selling/shipping profile.
-- ===========================================================================
create table org.vendor_types (
  code text primary key check (code ~ '^[a-z_]+$'),
  name text not null,
  -- Behaviour comes from capability flags, never from branching on the type name.
  prep_time_based boolean not null default false,
  perishable boolean not null default false,
  requires_license_verification boolean not null default false,
  supports_prescriptions boolean not null default false,
  supports_age_restricted boolean not null default false,
  is_active boolean not null default true
);

create table org.organizations (
  id uuid primary key default platform.uuid_generate_v7(),
  slug extensions.citext not null unique check (slug ~ '^[a-z0-9](-?[a-z0-9])*$' and char_length(slug::text) between 3 and 48),
  display_name text not null check (char_length(display_name) between 1 and 120),
  legal_name text,
  country_code char(2) not null references geo.countries (code),
  registration_number text,
  status text not null default 'pending_verification'
    check (status in ('pending_verification', 'active', 'suspended', 'closed')),
  verified_at timestamptz,
  verified_by uuid references identity.users (id),
  is_demo boolean not null default false,
  created_by uuid not null references identity.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'active' or verified_at is not null)
);

create trigger organizations_updated_at before update on org.organizations
  for each row execute function platform.set_updated_at();

create table org.organization_members (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  user_id uuid not null references identity.users (id),
  role_code text not null references identity.roles (code),
  -- true = every branch; false = only the branches in org.member_branch_scopes
  all_branches boolean not null default true,
  status text not null default 'active' check (status in ('invited', 'active', 'removed')),
  invited_by uuid references identity.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index organization_members_user_idx on org.organization_members (user_id) where status = 'active';
create trigger organization_members_updated_at before update on org.organization_members
  for each row execute function platform.set_updated_at();

-- Organization roles only (a platform role cannot be granted inside a tenant).
create or replace function org.check_member_role_scope()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from identity.roles r where r.code = new.role_code and r.scope = 'organization') then
    raise exception 'role % is not an organization role', new.role_code using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger organization_members_role_scope before insert or update of role_code on org.organization_members
  for each row execute function org.check_member_role_scope();

create table org.vendors (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null unique references org.organizations (id),
  vendor_type_code text not null references org.vendor_types (code),
  -- A business can sell on the marketplace, use only logistics, or both (section 68).
  sells_on_marketplace boolean not null default false,
  uses_logistics boolean not null default true,
  description text,
  logo_path text,
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (sells_on_marketplace or uses_logistics)
);

create trigger vendors_updated_at before update on org.vendors
  for each row execute function platform.set_updated_at();

-- ===========================================================================
-- ADDRESSES AND LOCATIONS
-- Address = what a person says. Location = a point we can navigate to, with
-- its source and accuracy (constitution section 20).
-- ===========================================================================
create table geo.addresses (
  id uuid primary key default platform.uuid_generate_v7(),
  -- Owner: exactly one of an organization (branch/pickup addresses) or a user (saved addresses).
  organization_id uuid references org.organizations (id),
  owner_user_id uuid references identity.users (id),
  label text,
  line1 text not null check (char_length(line1) between 1 and 300),
  area text,
  landmark text,
  building_description text,
  delivery_instructions text,
  city_id uuid not null references geo.cities (id),
  contact_name text,
  contact_phone_e164 text check (contact_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(organization_id, owner_user_id) = 1)
);

create index addresses_owner_user_idx on geo.addresses (owner_user_id) where archived_at is null;
create index addresses_org_idx on geo.addresses (organization_id) where archived_at is null;
create trigger addresses_updated_at before update on geo.addresses
  for each row execute function platform.set_updated_at();

create table geo.locations (
  id uuid primary key default platform.uuid_generate_v7(),
  address_id uuid not null references geo.addresses (id),
  point extensions.geometry(Point, 4326) not null,
  source text not null check (source in ('gps', 'map_pin', 'geocode', 'driver_confirmed')),
  accuracy_m integer check (accuracy_m >= 0),
  verification text not null default 'unverified'
    check (verification in ('unverified', 'customer_confirmed', 'driver_confirmed', 'rejected')),
  captured_at timestamptz not null default now(),
  captured_by uuid references identity.users (id)
);

create index locations_address_idx on geo.locations (address_id, captured_at desc);
create index locations_point_gix on geo.locations using gist (point);

-- ===========================================================================
-- BRANCHES
-- ===========================================================================
create table org.vendor_branches (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  vendor_id uuid not null references org.vendors (id),
  name text not null,
  code text not null check (code ~ '^[a-z0-9-]+$'),
  kind text not null default 'store' check (kind in ('store', 'warehouse', 'pickup_point', 'kitchen')),
  address_id uuid not null references geo.addresses (id),
  point extensions.geometry(Point, 4326) not null,
  city_id uuid not null references geo.cities (id),
  zone_id uuid references geo.zones (id),
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  accepts_orders boolean not null default false,
  avg_prep_minutes integer not null default 15 check (avg_prep_minutes between 0 and 720),
  -- Coverage is a polygon or a radius; neither = the whole service area.
  coverage extensions.geometry(MultiPolygon, 4326) check (coverage is null or extensions.st_isvalid(coverage)),
  coverage_radius_m integer check (coverage_radius_m > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (id, organization_id),
  check (coverage is null or coverage_radius_m is null)
);

create index vendor_branches_org_idx on org.vendor_branches (organization_id);
create index vendor_branches_city_idx on org.vendor_branches (city_id) where is_active;
create index vendor_branches_point_gix on org.vendor_branches using gist (point);
create trigger vendor_branches_updated_at before update on org.vendor_branches
  for each row execute function platform.set_updated_at();

-- Keep denormalized organization_id consistent with the vendor.
create or replace function org.check_branch_vendor_org()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from org.vendors v where v.id = new.vendor_id and v.organization_id = new.organization_id) then
    raise exception 'branch organization does not match vendor organization' using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger vendor_branches_org_consistency before insert or update of vendor_id, organization_id on org.vendor_branches
  for each row execute function org.check_branch_vendor_org();

create table org.branch_opening_hours (
  branch_id uuid not null references org.vendor_branches (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  opens_at time not null,
  closes_at time not null,
  -- closes_at < opens_at means the branch closes after midnight.
  primary key (branch_id, weekday, opens_at),
  check (opens_at <> closes_at)
);

create table org.member_branch_scopes (
  member_id uuid not null references org.organization_members (id) on delete cascade,
  branch_id uuid not null references org.vendor_branches (id) on delete cascade,
  primary key (member_id, branch_id)
);

-- ===========================================================================
-- CUSTOMERS (marketplace buyers). Recipients of logistics-only deliveries are
-- stored on the delivery stop, not as customers of the platform.
-- ===========================================================================
create table identity.customers (
  id uuid primary key default platform.uuid_generate_v7(),
  user_id uuid not null unique references identity.users (id),
  default_address_id uuid references geo.addresses (id),
  marketing_opt_in boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger customers_updated_at before update on identity.customers
  for each row execute function platform.set_updated_at();

-- Platform staff grants. city_id null = all cities.
create table identity.platform_role_grants (
  id uuid primary key default platform.uuid_generate_v7(),
  user_id uuid not null references identity.users (id),
  role_code text not null references identity.roles (code),
  city_id uuid references geo.cities (id),
  granted_by uuid references identity.users (id),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint platform_role_grants_unique unique nulls not distinct (user_id, role_code, city_id)
);

create index platform_role_grants_user_idx on identity.platform_role_grants (user_id) where revoked_at is null;

create or replace function identity.check_platform_role_scope()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from identity.roles r where r.code = new.role_code and r.scope = 'platform') then
    raise exception 'role % is not a platform role', new.role_code using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger platform_role_grants_scope before insert or update of role_code on identity.platform_role_grants
  for each row execute function identity.check_platform_role_scope();

-- API credentials for external integrations. Only a SHA-256 hash is stored.
create table identity.api_credentials (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  name text not null,
  environment text not null check (environment in ('test', 'live')),
  key_prefix text not null check (key_prefix ~ '^qr_(test|live)_[A-Za-z0-9]{6}$'),
  key_hash char(64) not null unique,
  permissions text[] not null check (cardinality(permissions) > 0),
  created_by uuid not null references identity.users (id),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz
);

create index api_credentials_org_idx on identity.api_credentials (organization_id) where revoked_at is null;
