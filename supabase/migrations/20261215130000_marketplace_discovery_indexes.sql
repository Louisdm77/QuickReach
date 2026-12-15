-- Search and discovery indexes for the customer marketplace.
-- Keep the existing ILIKE search behavior while allowing indexed substring
-- matches across store names, product names, and branch address text.
create extension if not exists pg_trgm with schema extensions;

create index if not exists organizations_marketplace_name_trgm_idx
  on org.organizations using gin (display_name extensions.gin_trgm_ops)
  where status = 'active';

create index if not exists products_marketplace_name_trgm_idx
  on catalog.products using gin (name extensions.gin_trgm_ops)
  where status = 'active';

create index if not exists addresses_marketplace_search_trgm_idx
  on geo.addresses using gin ((coalesce(area, '') || ' ' || line1) extensions.gin_trgm_ops)
  where archived_at is null;

-- The listing resolves one active branch per organization, constrained to the
-- selected city. This composite index supports that lookup without changing
-- any branch permissions or checkout behavior.
create index if not exists vendor_branches_marketplace_org_city_idx
  on org.vendor_branches (organization_id, city_id, created_at)
  where is_active;
