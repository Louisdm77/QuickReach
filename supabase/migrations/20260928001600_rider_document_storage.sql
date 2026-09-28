-- Private file storage for rider documents (ID, rider's permit, bike papers, photo).
--
-- Files live in a private Supabase Storage bucket. A rider may only add files
-- inside their own folder (<driver id>/...); only the rider and staff allowed
-- to view rider documents can read them, and staff get short-lived links.
-- The database row in fleet.driver_documents is written by the server only
-- after it has checked the file really arrived.
--
-- Plain PostgreSQL (the local and CI test databases) has no storage schema, so
-- this migration only sets up storage when it exists (on Supabase).

do $migration$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    raise notice 'no storage schema here; rider document storage is set up on Supabase only';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('rider-documents', 'rider-documents', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
  on conflict (id) do update
    set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  execute $p$
    create policy rider_documents_insert_own on storage.objects for insert to authenticated
    with check (bucket_id = 'rider-documents' and (storage.foldername(name))[1] = authz.current_driver_id()::text)
  $p$;
  execute $p$
    create policy rider_documents_read on storage.objects for select to authenticated
    using (
      bucket_id = 'rider-documents'
      and ((storage.foldername(name))[1] = authz.current_driver_id()::text
           or authz.has_platform_permission('platform.drivers.view_documents'))
    )
  $p$;
end
$migration$;

-- Documents are replaced, not edited: a newer upload of the same kind retires the older one.
create index driver_documents_driver_kind_idx on fleet.driver_documents (driver_id, kind, submitted_at desc);
