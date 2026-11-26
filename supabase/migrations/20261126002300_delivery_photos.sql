-- Proof-of-delivery photos (the receiver holding the package).
--
-- Files live in a private Supabase Storage bucket, one folder per delivery
-- (<delivery id>/...). Only the rider assigned to that delivery may add a file,
-- and only while they have the package. The business that sent it, the person
-- who sent a package, and Deliverr staff who can view the delivery may read
-- it, for 90 days. The path is saved in logistics.proof_of_delivery.photo_path
-- by the server only after it has checked the file arrived.
--
-- The app requires the photo at the drop-off only once this bucket exists.
-- Plain PostgreSQL (the local and CI test databases) has no storage schema, so
-- this migration only sets up storage when it exists (on Supabase).

create or replace function authz.can_add_delivery_photo(folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from logistics.deliveries d
    where d.id::text = folder
      and d.assigned_driver_id = authz.current_driver_id()
      and d.status in ('picked_up', 'in_transit', 'failed')
  )
$$;

create or replace function authz.can_view_delivery_photo(folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from logistics.deliveries d
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    where d.id::text = folder
      and (
        authz.has_org_permission(d.organization_id, 'deliveries.view', d.pickup_branch_id)
        or authz.has_platform_permission('deliveries.view', d.city_id)
        or (r.sender_customer_id is not null and r.sender_customer_id = authz.current_customer_id())
      )
  )
$$;

revoke all on function authz.can_add_delivery_photo(text) from public;
revoke all on function authz.can_view_delivery_photo(text) from public;
grant execute on function authz.can_add_delivery_photo(text) to authenticated;
grant execute on function authz.can_view_delivery_photo(text) to authenticated;

do $migration$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    raise notice 'no storage schema here; delivery photo storage is set up on Supabase only';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('delivery-photos', 'delivery-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update
    set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  execute $p$
    create policy delivery_photos_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'delivery-photos' and authz.can_add_delivery_photo((storage.foldername(name))[1]))
  $p$;
  execute $p$
    create policy delivery_photos_read on storage.objects for select to authenticated
    using (
      bucket_id = 'delivery-photos'
      and created_at > now() - interval '90 days'
      and authz.can_view_delivery_photo((storage.foldername(name))[1])
    )
  $p$;
end
$migration$;
