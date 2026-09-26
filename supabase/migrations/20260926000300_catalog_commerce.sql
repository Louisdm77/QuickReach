-- Catalog, inventory, orders and fulfillment.

-- ===========================================================================
-- Generic, server-authoritative status enforcement (constitution 13 and 14).
--
-- Attached to orders, fulfillments and deliveries:
--   * INSERT must start in the machine's initial state.
--   * UPDATE of status must follow an edge in the entity's transitions table.
--   * Every change writes a history row, stamped with the actor and request
--     from transaction-local settings. The client cannot skip or forge it.
--
-- Trigger arguments: transitions table, history table, history FK column, initial status.
-- ===========================================================================
create or replace function platform.enforce_status_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  transitions_table text := tg_argv[0];
  history_table text := tg_argv[1];
  fk_column text := tg_argv[2];
  initial_status text := tg_argv[3];
  matched_event text;
  requested_event text := nullif(current_setting('app.transition_event', true), '');
begin
  if tg_op = 'INSERT' then
    if new.status <> initial_status then
      raise exception '% must be created in status %, not %', tg_table_name, initial_status, new.status
        using errcode = '23514';
    end if;
  elsif new.status is distinct from old.status then
    execute format(
      'select event from %s where from_status = $1 and to_status = $2 and ($3::text is null or event = $3) order by event limit 1',
      transitions_table
    ) into matched_event using old.status, new.status, requested_event;

    if matched_event is null then
      raise exception 'illegal % status transition % -> %', tg_table_name, old.status, new.status
        using errcode = '23514';
    end if;
    new.status_changed_at := now();
  else
    return new;
  end if;

  -- History FKs are DEFERRABLE INITIALLY DEFERRED because on INSERT this BEFORE
  -- trigger runs before the parent row exists; the FK is checked at commit.
  execute format(
    'insert into %s (%I, organization_id, from_status, to_status, event, actor_type, actor_id, reason, request_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
    history_table, fk_column
  ) using
    new.id,
    new.organization_id,
    case when tg_op = 'INSERT' then null else old.status end,
    new.status,
    coalesce(matched_event, 'create'),
    platform.current_actor_type(),
    platform.current_actor_id(),
    nullif(current_setting('app.transition_reason', true), ''),
    platform.current_request_id();

  return new;
end
$$;

-- ===========================================================================
-- CATALOG
-- ===========================================================================
create table catalog.categories (
  id uuid primary key default platform.uuid_generate_v7(),
  -- null = marketplace-wide category; otherwise a vendor's own menu section.
  organization_id uuid references org.organizations (id),
  parent_id uuid references catalog.categories (id),
  name text not null,
  slug text not null check (slug ~ '^[a-z0-9-]+$'),
  position integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint categories_slug_unique unique nulls not distinct (organization_id, parent_id, slug)
);

create trigger categories_updated_at before update on catalog.categories
  for each row execute function platform.set_updated_at();

create table catalog.products (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  vendor_id uuid not null references org.vendors (id),
  category_id uuid references catalog.categories (id),
  name text not null check (char_length(name) between 1 and 200),
  description text,
  status text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  requires_prescription boolean not null default false,
  is_age_restricted boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id)
);

create index products_org_status_idx on catalog.products (organization_id, status);
create index products_category_idx on catalog.products (category_id) where status = 'active';
create index products_name_search_idx on catalog.products using gin (to_tsvector('simple', name));
create trigger products_updated_at before update on catalog.products
  for each row execute function platform.set_updated_at();

create table catalog.product_images (
  id uuid primary key default platform.uuid_generate_v7(),
  product_id uuid not null,
  organization_id uuid not null,
  storage_path text not null,
  position integer not null default 0,
  alt_text text,
  foreign key (product_id, organization_id) references catalog.products (id, organization_id) on delete cascade
);

create table catalog.product_variants (
  id uuid primary key default platform.uuid_generate_v7(),
  product_id uuid not null,
  organization_id uuid not null,
  sku text not null,
  name text not null default 'Default',
  price_minor bigint not null check (price_minor >= 0),
  compare_at_minor bigint check (compare_at_minor >= 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  size_class text not null default 'small' check (size_class in ('envelope', 'small', 'medium', 'large', 'bulky')),
  weight_grams integer check (weight_grams > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, sku),
  unique (id, organization_id),
  foreign key (product_id, organization_id) references catalog.products (id, organization_id)
);

create index product_variants_product_idx on catalog.product_variants (product_id);
create trigger product_variants_updated_at before update on catalog.product_variants
  for each row execute function platform.set_updated_at();

-- Add-ons and choices (e.g. "extra protein", "size").
create table catalog.option_groups (
  id uuid primary key default platform.uuid_generate_v7(),
  product_id uuid not null,
  organization_id uuid not null,
  name text not null,
  min_select integer not null default 0 check (min_select >= 0),
  max_select integer not null default 1 check (max_select >= 1),
  position integer not null default 0,
  check (min_select <= max_select),
  unique (id, organization_id),
  foreign key (product_id, organization_id) references catalog.products (id, organization_id) on delete cascade
);

create table catalog.options (
  id uuid primary key default platform.uuid_generate_v7(),
  option_group_id uuid not null,
  organization_id uuid not null,
  name text not null,
  price_delta_minor bigint not null default 0 check (price_delta_minor >= 0),
  is_active boolean not null default true,
  position integer not null default 0,
  foreign key (option_group_id, organization_id) references catalog.option_groups (id, organization_id) on delete cascade
);

-- ===========================================================================
-- INVENTORY: stock per variant per location (branch or warehouse).
-- ===========================================================================
create table catalog.inventory_locations (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  branch_id uuid,
  name text not null,
  is_active boolean not null default true,
  unique (id, organization_id),
  foreign key (branch_id, organization_id) references org.vendor_branches (id, organization_id)
);

create table catalog.inventory_levels (
  variant_id uuid not null,
  location_id uuid not null,
  organization_id uuid not null,
  track_stock boolean not null default true,
  on_hand integer not null default 0 check (on_hand >= 0),
  reserved integer not null default 0 check (reserved >= 0),
  updated_at timestamptz not null default now(),
  primary key (variant_id, location_id),
  -- Overselling is impossible at the database level.
  check (reserved <= on_hand),
  foreign key (variant_id, organization_id) references catalog.product_variants (id, organization_id),
  foreign key (location_id, organization_id) references catalog.inventory_locations (id, organization_id)
);

create trigger inventory_levels_updated_at before update on catalog.inventory_levels
  for each row execute function platform.set_updated_at();

create table catalog.inventory_movements (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null,
  variant_id uuid not null,
  location_id uuid not null,
  kind text not null check (kind in ('receive', 'adjust', 'reserve', 'release', 'sell', 'return')),
  quantity integer not null check (quantity <> 0),
  reference_type text,
  reference_id uuid,
  actor_id uuid,
  reason text,
  occurred_at timestamptz not null default now(),
  foreign key (variant_id, location_id) references catalog.inventory_levels (variant_id, location_id)
);

create index inventory_movements_variant_idx on catalog.inventory_movements (variant_id, occurred_at desc);
create trigger inventory_movements_append_only before update or delete on catalog.inventory_movements
  for each row execute function platform.forbid_mutation();

-- ===========================================================================
-- ORDERS (commerce). Totals are computed on the server from a price quote and
-- checked here; the client never supplies prices (constitution section 11).
-- ===========================================================================
create table commerce.order_transitions (
  event text not null,
  from_status text not null,
  to_status text not null,
  primary key (event, from_status)
);

create table commerce.orders (
  id uuid primary key default platform.uuid_generate_v7(),
  reference text not null unique check (reference ~ '^QR-[2-9A-HJKMNP-Z]{7}$'),
  organization_id uuid not null references org.organizations (id),
  vendor_id uuid not null references org.vendors (id),
  branch_id uuid not null,
  customer_id uuid references identity.customers (id),
  channel text not null check (channel in ('marketplace', 'external', 'api', 'manual', 'corporate')),
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'preparing', 'ready', 'fulfilled', 'cancelled', 'partially_refunded', 'refunded', 'disputed')),
  fulfillment_method text not null check (fulfillment_method in ('delivery', 'pickup')),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  delivery_fee_minor bigint not null default 0 check (delivery_fee_minor >= 0),
  service_fee_minor bigint not null default 0 check (service_fee_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null check (total_minor >= 0),
  price_quote_id uuid,
  delivery_address_id uuid references geo.addresses (id),
  customer_note text check (char_length(customer_note) <= 1000),
  cancel_reason text,
  placed_at timestamptz not null default now(),
  status_changed_at timestamptz not null default now(),
  version integer not null default 1,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (branch_id, organization_id) references org.vendor_branches (id, organization_id),
  check (discount_minor <= subtotal_minor),
  check (total_minor = subtotal_minor - discount_minor + delivery_fee_minor + service_fee_minor + tax_minor),
  check (fulfillment_method = 'pickup' or delivery_address_id is not null),
  check (channel <> 'marketplace' or customer_id is not null)
);

create index orders_org_created_idx on commerce.orders (organization_id, created_at desc);
create index orders_branch_status_idx on commerce.orders (branch_id, status, created_at desc);
create index orders_customer_idx on commerce.orders (customer_id, created_at desc) where customer_id is not null;
create index orders_open_idx on commerce.orders (status, status_changed_at)
  where status in ('pending', 'confirmed', 'preparing', 'ready');

create trigger orders_updated_at before update on commerce.orders
  for each row execute function platform.set_updated_at();

create table commerce.order_items (
  id uuid primary key default platform.uuid_generate_v7(),
  order_id uuid not null,
  organization_id uuid not null,
  variant_id uuid,
  -- Snapshots: what the customer saw and paid, even if the product changes later.
  product_name text not null,
  variant_name text not null,
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  options_total_minor bigint not null default 0 check (options_total_minor >= 0),
  quantity integer not null check (quantity between 1 and 999),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  line_total_minor bigint not null,
  selected_options jsonb not null default '[]'::jsonb,
  foreign key (order_id, organization_id) references commerce.orders (id, organization_id),
  foreign key (variant_id, organization_id) references catalog.product_variants (id, organization_id),
  check (line_total_minor = (unit_price_minor + options_total_minor) * quantity - discount_minor),
  check (line_total_minor >= 0)
);

create index order_items_order_idx on commerce.order_items (order_id);

create table commerce.order_status_history (
  id uuid primary key default platform.uuid_generate_v7(),
  order_id uuid not null references commerce.orders (id) deferrable initially deferred,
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

create index order_status_history_order_idx on commerce.order_status_history (order_id, occurred_at);
create trigger order_status_history_append_only before update or delete on commerce.order_status_history
  for each row execute function platform.forbid_mutation();

create trigger orders_status_transition
  before insert or update of status on commerce.orders
  for each row execute function platform.enforce_status_transition(
    'commerce.order_transitions', 'commerce.order_status_history', 'order_id', 'pending'
  );

-- Links to orders and deliveries that originated outside QuickReach (WhatsApp,
-- Instagram, a website, a POS). The unique key makes re-sent imports idempotent.
create table commerce.external_order_references (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null references org.organizations (id),
  source text not null check (source in ('whatsapp', 'instagram', 'website', 'pos', 'api', 'phone', 'other')),
  external_id text not null check (char_length(external_id) between 1 and 200),
  order_id uuid references commerce.orders (id),
  created_at timestamptz not null default now(),
  unique (organization_id, source, external_id)
);

-- ===========================================================================
-- FULFILLMENT: work at the branch before handoff. One order may be split
-- across branches into several fulfillments.
-- ===========================================================================
create table commerce.fulfillment_transitions (
  event text not null,
  from_status text not null,
  to_status text not null,
  primary key (event, from_status)
);

create table commerce.fulfillments (
  id uuid primary key default platform.uuid_generate_v7(),
  order_id uuid not null,
  organization_id uuid not null,
  branch_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'picking', 'packing', 'ready_for_pickup', 'handed_off', 'cancelled')),
  estimated_ready_at timestamptz,
  ready_at timestamptz,
  handed_off_at timestamptz,
  status_changed_at timestamptz not null default now(),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (order_id, organization_id) references commerce.orders (id, organization_id),
  foreign key (branch_id, organization_id) references org.vendor_branches (id, organization_id)
);

create index fulfillments_order_idx on commerce.fulfillments (order_id);
create index fulfillments_branch_open_idx on commerce.fulfillments (branch_id, status)
  where status not in ('handed_off', 'cancelled');
create trigger fulfillments_updated_at before update on commerce.fulfillments
  for each row execute function platform.set_updated_at();

create table commerce.fulfillment_items (
  fulfillment_id uuid not null references commerce.fulfillments (id),
  order_item_id uuid not null references commerce.order_items (id),
  quantity integer not null check (quantity > 0),
  primary key (fulfillment_id, order_item_id)
);

create table commerce.fulfillment_status_history (
  id uuid primary key default platform.uuid_generate_v7(),
  fulfillment_id uuid not null references commerce.fulfillments (id) deferrable initially deferred,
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

create index fulfillment_status_history_idx on commerce.fulfillment_status_history (fulfillment_id, occurred_at);
create trigger fulfillment_status_history_append_only before update or delete on commerce.fulfillment_status_history
  for each row execute function platform.forbid_mutation();

create trigger fulfillments_status_transition
  before insert or update of status on commerce.fulfillments
  for each row execute function platform.enforce_status_transition(
    'commerce.fulfillment_transitions', 'commerce.fulfillment_status_history', 'fulfillment_id', 'pending'
  );

-- Reserved stock for an order until it is sold or released.
create table catalog.inventory_reservations (
  id uuid primary key default platform.uuid_generate_v7(),
  organization_id uuid not null,
  order_id uuid not null,
  variant_id uuid not null,
  location_id uuid not null,
  quantity integer not null check (quantity > 0),
  status text not null default 'held' check (status in ('held', 'committed', 'released')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (order_id, organization_id) references commerce.orders (id, organization_id),
  foreign key (variant_id, location_id) references catalog.inventory_levels (variant_id, location_id),
  unique (order_id, variant_id, location_id)
);

create index inventory_reservations_expiry_idx on catalog.inventory_reservations (expires_at) where status = 'held';
