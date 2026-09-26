-- Row Level Security (constitution sections 37 and 40).
--
-- Model:
--   * Every table in every QuickReach schema has RLS enabled (asserted by tests).
--   * Browser clients (anon/authenticated) get SELECT only, filtered by policy.
--     They never INSERT/UPDATE/DELETE: all writes go through server-side domain
--     services using the service role, which authorize() every action first.
--   * Tables with no policy are invisible to clients (ledger, outbox, secrets...).
--   * Policy logic lives in SECURITY DEFINER helpers in the `authz` schema, which
--     avoids policy recursion and keeps each policy short and auditable.

-- ===========================================================================
-- Helpers
-- ===========================================================================
create or replace function authz.has_platform_permission(permission text, city uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from identity.platform_role_grants g
    join identity.role_permissions rp on rp.role_code = g.role_code
    where g.user_id = auth.uid()
      and g.revoked_at is null
      and rp.permission_code = permission
      -- Grants limited to a city only apply to resources known to be in that city.
      and (g.city_id is null or g.city_id = city)
  )
$$;

create or replace function authz.is_org_member(org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from org.organization_members m
    where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active'
  )
$$;

create or replace function authz.has_org_permission(org uuid, permission text, branch uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from org.organization_members m
    join identity.role_permissions rp on rp.role_code = m.role_code
    where m.organization_id = org
      and m.user_id = auth.uid()
      and m.status = 'active'
      and rp.permission_code = permission
      and (
        m.all_branches
        -- Branch-scoped members only see rows that belong to one of their branches.
        or (branch is not null and exists (
          select 1 from org.member_branch_scopes s where s.member_id = m.id and s.branch_id = branch
        ))
      )
  )
$$;

create or replace function authz.current_driver_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select d.id from fleet.drivers d where d.user_id = auth.uid()
$$;

create or replace function authz.current_customer_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from identity.customers c where c.user_id = auth.uid()
$$;

-- Vendor staff, the assigned rider, the ordering customer, or platform staff for that city.
create or replace function authz.can_view_delivery(delivery uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from logistics.deliveries d
    where d.id = delivery
      and (
        authz.has_org_permission(d.organization_id, 'deliveries.view', d.pickup_branch_id)
        or (d.assigned_driver_id is not null and d.assigned_driver_id = authz.current_driver_id())
        or authz.has_platform_permission('deliveries.view', d.city_id)
        or exists (
          select 1
          from commerce.fulfillments f
          join commerce.orders o on o.id = f.order_id
          where f.id = d.fulfillment_id and o.customer_id = authz.current_customer_id()
        )
      )
  )
$$;

-- Recipient contact details and exact stops: vendor staff with the contact
-- permission, platform ops, and the assigned rider only while the job is active.
create or replace function authz.can_view_delivery_contact(delivery uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from logistics.deliveries d
    where d.id = delivery
      and (
        authz.has_org_permission(d.organization_id, 'deliveries.view_recipient_contact', d.pickup_branch_id)
        or authz.has_platform_permission('deliveries.view_recipient_contact', d.city_id)
        or (
          d.assigned_driver_id = authz.current_driver_id()
          and d.status in ('assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed')
        )
        or exists (
          select 1
          from commerce.fulfillments f
          join commerce.orders o on o.id = f.order_id
          where f.id = d.fulfillment_id and o.customer_id = authz.current_customer_id()
        )
      )
  )
$$;

create or replace function authz.can_view_order(order_row uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from commerce.orders o
    where o.id = order_row
      and (
        authz.has_org_permission(o.organization_id, 'orders.view', o.branch_id)
        or o.customer_id = authz.current_customer_id()
        or authz.has_platform_permission('orders.view')
      )
  )
$$;

create or replace function authz.can_view_user(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target = auth.uid()
    or authz.has_platform_permission('customers.view')
    or exists (
      select 1 from org.organization_members m
      where m.user_id = target and m.status <> 'removed'
        and authz.has_org_permission(m.organization_id, 'members.view')
    )
$$;

create or replace function authz.can_view_support_ticket(ticket uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from engagement.support_tickets t
    where t.id = ticket
      and (
        t.requester_user_id = auth.uid()
        or authz.has_platform_permission('support.view')
        or (t.organization_id is not null and authz.has_org_permission(t.organization_id, 'support.view'))
      )
  )
$$;

revoke all on all functions in schema authz from public;
grant usage on schema authz to anon, authenticated, service_role;
grant execute on all functions in schema authz to authenticated, service_role;

-- ===========================================================================
-- Enable RLS everywhere, and set grants: clients read only, service role all.
-- ===========================================================================
do $$
declare
  s text;
  t record;
  app_schemas text[] := array[
    'platform', 'identity', 'geo', 'org', 'catalog', 'commerce', 'logistics', 'fleet', 'pricing', 'finance', 'engagement'
  ];
begin
  foreach s in array app_schemas loop
    execute format('grant usage on schema %I to authenticated, service_role', s);
    execute format('revoke all on all tables in schema %I from anon, authenticated', s);
    execute format('grant select on all tables in schema %I to authenticated', s);
    execute format('grant all on all tables in schema %I to service_role', s);
    execute format('grant all on all sequences in schema %I to service_role', s);
    execute format('grant execute on all functions in schema %I to service_role', s);
    execute format('alter default privileges in schema %I grant all on tables to service_role', s);

    for t in
      select c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = s and c.relkind in ('r', 'p')
    loop
      execute format('alter table %I.%I enable row level security', s, t.relname);
    end loop;
  end loop;
end
$$;

-- Public reference data is readable before sign-in (city picker, business categories).
grant usage on schema geo, org to anon;
grant select on geo.countries, geo.regions, geo.cities, geo.service_areas, geo.zones, org.vendor_types to anon;

-- Secrets are not even selectable by clients, policy or not.
revoke select on identity.api_credentials from authenticated;
revoke select on platform.idempotency_keys, platform.webhook_events, platform.outbox_events,
  platform.outbox_deliveries, platform.integrations, platform.webhook_deliveries from authenticated;

-- ===========================================================================
-- Policies. SELECT only; no client write policies exist anywhere.
-- ===========================================================================

-- Reference and configuration data
create policy countries_read on geo.countries for select to anon, authenticated using (true);
create policy regions_read on geo.regions for select to anon, authenticated using (true);
create policy cities_read on geo.cities for select to anon, authenticated using (true);
create policy service_areas_read on geo.service_areas for select to anon, authenticated using (is_active or authz.has_platform_permission('platform.geo.manage'));
create policy zones_read on geo.zones for select to anon, authenticated using (is_active or authz.has_platform_permission('platform.geo.manage'));
create policy vendor_types_read on org.vendor_types for select to anon, authenticated using (true);
create policy permissions_read on identity.permissions for select to authenticated using (true);
create policy roles_read on identity.roles for select to authenticated using (true);
create policy role_permissions_read on identity.role_permissions for select to authenticated using (true);
create policy step_up_permissions_read on identity.step_up_permissions for select to authenticated using (true);
create policy order_transitions_read on commerce.order_transitions for select to authenticated using (true);
create policy fulfillment_transitions_read on commerce.fulfillment_transitions for select to authenticated using (true);
create policy delivery_transitions_read on logistics.delivery_transitions for select to authenticated using (true);
create policy payment_transitions_read on finance.payment_transitions for select to authenticated using (true);
create policy feature_flags_read on platform.feature_flags for select to authenticated using (true);

-- Identity
create policy users_read on identity.users for select to authenticated using (authz.can_view_user(id));
create policy customers_read on identity.customers for select to authenticated
  using (user_id = auth.uid() or authz.has_platform_permission('customers.view'));
create policy platform_role_grants_read on identity.platform_role_grants for select to authenticated
  using (user_id = auth.uid() or authz.has_platform_permission('platform.roles.manage'));

-- Organizations
create policy organizations_read on org.organizations for select to authenticated
  using (authz.is_org_member(id) or authz.has_platform_permission('org.view'));
create policy vendors_read on org.vendors for select to authenticated
  using (authz.is_org_member(organization_id) or authz.has_platform_permission('org.view'));
create policy members_read on org.organization_members for select to authenticated
  using (user_id = auth.uid() or authz.has_org_permission(organization_id, 'members.view') or authz.has_platform_permission('org.view'));
create policy member_branch_scopes_read on org.member_branch_scopes for select to authenticated
  using (exists (select 1 from org.organization_members m where m.id = member_id));
create policy branches_read on org.vendor_branches for select to authenticated
  using (authz.has_org_permission(organization_id, 'branches.view', id) or authz.has_platform_permission('org.view', city_id));
create policy opening_hours_read on org.branch_opening_hours for select to authenticated
  using (exists (select 1 from org.vendor_branches b where b.id = branch_id));

-- Addresses and locations
create policy addresses_read on geo.addresses for select to authenticated
  using (
    owner_user_id = auth.uid()
    or (organization_id is not null and authz.is_org_member(organization_id))
    or authz.has_platform_permission('customers.view', city_id)
  );
create policy locations_read on geo.locations for select to authenticated
  using (exists (select 1 from geo.addresses a where a.id = address_id));

-- Catalog and inventory
create policy categories_read on catalog.categories for select to authenticated
  using (organization_id is null or authz.has_org_permission(organization_id, 'catalog.view') or authz.has_platform_permission('org.view'));
create policy products_read on catalog.products for select to authenticated
  using (authz.is_org_member(organization_id) or authz.has_platform_permission('org.view'));
create policy product_images_read on catalog.product_images for select to authenticated
  using (exists (select 1 from catalog.products p where p.id = product_id));
create policy product_variants_read on catalog.product_variants for select to authenticated
  using (exists (select 1 from catalog.products p where p.id = product_id));
create policy option_groups_read on catalog.option_groups for select to authenticated
  using (exists (select 1 from catalog.products p where p.id = product_id));
create policy options_read on catalog.options for select to authenticated
  using (exists (select 1 from catalog.option_groups g where g.id = option_group_id));
create policy inventory_locations_read on catalog.inventory_locations for select to authenticated
  using (authz.has_org_permission(organization_id, 'inventory.view', branch_id) or authz.has_platform_permission('org.view'));
create policy inventory_levels_read on catalog.inventory_levels for select to authenticated
  using (exists (select 1 from catalog.inventory_locations l where l.id = location_id));
create policy inventory_movements_read on catalog.inventory_movements for select to authenticated
  using (exists (select 1 from catalog.inventory_locations l where l.id = location_id));
create policy inventory_reservations_read on catalog.inventory_reservations for select to authenticated
  using (exists (select 1 from catalog.inventory_locations l where l.id = location_id));

-- Orders and fulfillment
create policy orders_read on commerce.orders for select to authenticated using (authz.can_view_order(id));
create policy order_items_read on commerce.order_items for select to authenticated using (authz.can_view_order(order_id));
create policy order_history_read on commerce.order_status_history for select to authenticated using (authz.can_view_order(order_id));
create policy external_refs_read on commerce.external_order_references for select to authenticated
  using (authz.has_org_permission(organization_id, 'orders.view') or authz.has_platform_permission('orders.view'));
create policy fulfillments_read on commerce.fulfillments for select to authenticated using (authz.can_view_order(order_id));
create policy fulfillment_items_read on commerce.fulfillment_items for select to authenticated
  using (exists (select 1 from commerce.fulfillments f where f.id = fulfillment_id));
create policy fulfillment_history_read on commerce.fulfillment_status_history for select to authenticated
  using (exists (select 1 from commerce.fulfillments f where f.id = fulfillment_id));

-- Fleet
create policy drivers_read on fleet.drivers for select to authenticated
  using (user_id = auth.uid() or authz.has_platform_permission('platform.drivers.verify') or authz.has_platform_permission('platform.live_ops.view', home_city_id));
create policy driver_documents_read on fleet.driver_documents for select to authenticated
  using (driver_id = authz.current_driver_id() or authz.has_platform_permission('platform.drivers.view_documents'));
create policy vehicles_read on fleet.vehicles for select to authenticated
  using (
    exists (select 1 from fleet.driver_vehicles dv where dv.vehicle_id = id and dv.driver_id = authz.current_driver_id())
    or authz.has_platform_permission('platform.drivers.verify')
    or authz.has_platform_permission('platform.live_ops.view')
  );
create policy driver_vehicles_read on fleet.driver_vehicles for select to authenticated
  using (driver_id = authz.current_driver_id() or authz.has_platform_permission('platform.drivers.verify') or authz.has_platform_permission('platform.live_ops.view'));
create policy driver_availability_read on fleet.driver_availability for select to authenticated
  using (driver_id = authz.current_driver_id() or authz.has_platform_permission('platform.live_ops.view', city_id));
-- Precise rider positions: the rider and live-ops staff only. Customers see the
-- rider on their own delivery through a server-filtered realtime channel instead.
create policy driver_positions_read on fleet.driver_positions for select to authenticated
  using (driver_id = authz.current_driver_id() or authz.has_platform_permission('platform.live_ops.view'));

-- Pricing
create policy rule_sets_read on pricing.rule_sets for select to authenticated using (authz.has_platform_permission('pricing.view', city_id));
create policy rules_read on pricing.rules for select to authenticated
  using (exists (select 1 from pricing.rule_sets r where r.id = rule_set_id));
create policy price_quotes_read on pricing.price_quotes for select to authenticated
  using (
    customer_id = authz.current_customer_id()
    or (organization_id is not null and authz.is_org_member(organization_id))
    or authz.has_platform_permission('pricing.view')
  );

-- Logistics
create policy delivery_requests_read on logistics.delivery_requests for select to authenticated
  using (authz.has_org_permission(organization_id, 'deliveries.view', branch_id) or authz.has_platform_permission('deliveries.view'));
create policy deliveries_read on logistics.deliveries for select to authenticated using (authz.can_view_delivery(id));
create policy delivery_stops_read on logistics.delivery_stops for select to authenticated using (authz.can_view_delivery_contact(delivery_id));
create policy delivery_history_read on logistics.delivery_status_history for select to authenticated using (authz.can_view_delivery(delivery_id));
create policy delivery_events_read on logistics.delivery_events for select to authenticated using (authz.can_view_delivery(delivery_id));
create policy delivery_assignments_read on logistics.delivery_assignments for select to authenticated
  using (driver_id = authz.current_driver_id() or authz.has_platform_permission('deliveries.assign'));
create policy dispatch_decisions_read on logistics.dispatch_decisions for select to authenticated
  using (authz.has_platform_permission('deliveries.assign'));
create policy proof_read on logistics.proof_of_delivery for select to authenticated using (authz.can_view_delivery(delivery_id));
create policy failures_read on logistics.delivery_failures for select to authenticated using (authz.can_view_delivery(delivery_id));
create policy confidence_read on logistics.delivery_confidence_factors for select to authenticated
  using (
    exists (
      select 1 from logistics.deliveries d
      where d.id = delivery_id
        and (authz.has_org_permission(d.organization_id, 'deliveries.view', d.pickup_branch_id) or authz.has_platform_permission('deliveries.view', d.city_id))
    )
  );
create policy tracks_read on logistics.delivery_tracks for select to authenticated using (authz.can_view_delivery(delivery_id));

-- Finance
create policy payment_intents_read on finance.payment_intents for select to authenticated
  using (payer_user_id = auth.uid() or authz.has_org_permission(organization_id, 'payments.view') or authz.has_platform_permission('payments.view'));
create policy payment_history_read on finance.payment_status_history for select to authenticated
  using (exists (select 1 from finance.payment_intents p where p.id = payment_intent_id));
-- Raw provider payloads: platform finance staff only.
create policy payment_transactions_read on finance.payment_transactions for select to authenticated
  using (authz.has_platform_permission('payments.view'));
create policy refunds_read on finance.refunds for select to authenticated
  using (authz.has_org_permission(organization_id, 'payments.view') or authz.has_platform_permission('payments.view'));
create policy ledger_accounts_read on finance.ledger_accounts for select to authenticated using (authz.has_platform_permission('settlements.view'));
create policy ledger_journals_read on finance.ledger_journals for select to authenticated using (authz.has_platform_permission('settlements.view'));
create policy ledger_entries_read on finance.ledger_entries for select to authenticated using (authz.has_platform_permission('settlements.view'));
create policy account_balances_read on finance.account_balances for select to authenticated using (authz.has_platform_permission('settlements.view'));
create policy commission_read on finance.commission_agreements for select to authenticated
  using ((organization_id is not null and authz.has_org_permission(organization_id, 'settlements.view')) or authz.has_platform_permission('pricing.view'));
create policy payout_accounts_read on finance.payout_accounts for select to authenticated
  using (
    (organization_id is not null and authz.has_org_permission(organization_id, 'settlements.view'))
    or (driver_id is not null and driver_id = authz.current_driver_id())
    or authz.has_platform_permission('settlements.view')
  );
create policy settlements_read on finance.settlements for select to authenticated
  using (authz.has_org_permission(organization_id, 'settlements.view') or authz.has_platform_permission('settlements.view'));
create policy settlement_lines_read on finance.settlement_lines for select to authenticated
  using (exists (select 1 from finance.settlements s where s.id = settlement_id));
create policy settlement_adjustments_read on finance.settlement_adjustments for select to authenticated
  using (exists (select 1 from finance.settlements s where s.id = settlement_id));
create policy payouts_read on finance.payouts for select to authenticated
  using (
    (organization_id is not null and authz.has_org_permission(organization_id, 'settlements.view'))
    or (driver_id is not null and driver_id = authz.current_driver_id())
    or authz.has_platform_permission('settlements.view')
  );

-- Engagement
create policy notification_preferences_read on engagement.notification_preferences for select to authenticated using (user_id = auth.uid());
create policy notifications_read on engagement.notifications for select to authenticated
  using (recipient_user_id = auth.uid() and channel = 'in_app');
create policy reviews_read on engagement.reviews for select to authenticated
  using (
    status = 'published'
    or author_customer_id = authz.current_customer_id()
    or authz.has_platform_permission('reviews.moderate')
  );
create policy support_tickets_read on engagement.support_tickets for select to authenticated using (authz.can_view_support_ticket(id));
create policy support_messages_read on engagement.support_messages for select to authenticated
  using (authz.can_view_support_ticket(ticket_id) and (not is_internal or authz.has_platform_permission('support.view')));

-- Platform
create policy audit_log_read on platform.audit_log for select to authenticated using (authz.has_platform_permission('platform.audit.view'));
create policy webhook_endpoints_read on platform.webhook_endpoints for select to authenticated
  using (authz.has_org_permission(organization_id, 'webhooks.manage'));
