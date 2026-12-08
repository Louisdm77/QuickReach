-- Rider profile photos are public because they appear on customer-facing rider profiles.
-- Keep them in a dedicated bucket: rider identity documents remain private.
alter table fleet.drivers add column profile_photo_path text;

do $migration$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    raise notice 'no storage schema here; rider photo storage is configured on Supabase only';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('rider-photos', 'rider-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update
    set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  execute $p$
    create policy rider_photos_insert_own on storage.objects for insert to authenticated
    with check (bucket_id = 'rider-photos' and (storage.foldername(name))[1] = authz.current_driver_id()::text)
  $p$;
  execute $p$
    create policy rider_photos_update_own on storage.objects for update to authenticated
    using (bucket_id = 'rider-photos' and (storage.foldername(name))[1] = authz.current_driver_id()::text)
    with check (bucket_id = 'rider-photos' and (storage.foldername(name))[1] = authz.current_driver_id()::text)
  $p$;
  execute $p$
    create policy rider_photos_delete_own on storage.objects for delete to authenticated
    using (bucket_id = 'rider-photos' and (storage.foldername(name))[1] = authz.current_driver_id()::text)
  $p$;
end
$migration$;
