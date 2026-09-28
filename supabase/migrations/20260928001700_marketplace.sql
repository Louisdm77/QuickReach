-- Customers ordering from businesses (the marketplace).
--
-- 1. "Customer" becomes a fourth kind of account. One role per account still
--    applies: a customer account is not also staff, a business or a rider.
-- 2. Product photos live in a public storage bucket (anyone may view a shop's
--    photos); only members of the business who may manage its catalogue can
--    add or remove them, inside the business's own folder.
-- 3. Orders keep who to deliver to, and the preparation time the business gave.

-- ------------------------------------------------------------------ 1. role
create or replace function identity.account_role(p_user uuid, p_ignore text default null)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_ignore is distinct from 'staff'
         and exists (select 1 from identity.platform_role_grants g where g.user_id = p_user and g.revoked_at is null) then 'staff'
    when p_ignore is distinct from 'business'
         and exists (select 1 from org.organization_members m where m.user_id = p_user and m.status in ('invited', 'active')) then 'business'
    when p_ignore is distinct from 'rider'
         and exists (select 1 from fleet.drivers d where d.user_id = p_user and d.status not in ('offboarded', 'rejected')) then 'rider'
    when p_ignore is distinct from 'customer'
         and exists (select 1 from identity.customers c where c.user_id = p_user) then 'customer'
  end
$$;

create trigger customers_one_role
  before insert or update of user_id on identity.customers
  for each row execute function identity.enforce_one_role('customer');

-- ---------------------------------------------------------- 2. product photos
do $migration$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    raise notice 'no storage schema here; product photo storage is set up on Supabase only';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('product-images', 'product-images', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update
    set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  execute $p$
    create policy product_images_insert on storage.objects for insert to authenticated
    with check (
      bucket_id = 'product-images'
      and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               then authz.has_org_permission(((storage.foldername(name))[1])::uuid, 'catalog.manage')
               else false end
    )
  $p$;
  execute $p$
    create policy product_images_delete on storage.objects for delete to authenticated
    using (
      bucket_id = 'product-images'
      and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               then authz.has_org_permission(((storage.foldername(name))[1])::uuid, 'catalog.manage')
               else false end
    )
  $p$;
end
$migration$;

-- ---------------------------------------------------------------- 3. orders
alter table commerce.orders
  add column recipient_name text check (char_length(recipient_name) between 1 and 120),
  add column recipient_phone_e164 text check (recipient_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  add column prep_minutes smallint check (prep_minutes between 0 and 240),
  add column accepted_at timestamptz,
  add column vendor_note text check (char_length(vendor_note) <= 300);

alter table commerce.orders
  add constraint orders_marketplace_recipient check (channel <> 'marketplace' or (recipient_name is not null and recipient_phone_e164 is not null));

