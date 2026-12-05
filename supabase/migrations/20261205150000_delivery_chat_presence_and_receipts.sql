-- Per-assignment delivery chat privacy, typing presence and message receipts.
-- Customers retain the full delivery conversation. Each newly assigned rider
-- receives a fresh chat session and can only read messages from that session.

alter table logistics.deliveries
  add column chat_session_id uuid not null default gen_random_uuid();

alter table logistics.delivery_chat_messages
  add column chat_session_id uuid,
  add column delivered_at timestamptz,
  add column read_at timestamptz;

update logistics.delivery_chat_messages m
set chat_session_id = d.chat_session_id
from logistics.deliveries d
where d.id = m.delivery_id;

alter table logistics.delivery_chat_messages
  alter column chat_session_id set not null;

create index delivery_chat_messages_session_idx
  on logistics.delivery_chat_messages (delivery_id, chat_session_id, created_at, id);

create index delivery_chat_messages_unread_idx
  on logistics.delivery_chat_messages (delivery_id, chat_session_id, sender_user_id, read_at)
  where read_at is null;

create or replace function logistics.rotate_delivery_chat_session()
returns trigger
language plpgsql
set search_path = pg_catalog, logistics
as $$
begin
  if old.assigned_driver_id is distinct from new.assigned_driver_id then
    new.chat_session_id := gen_random_uuid();
  end if;
  return new;
end;
$$;

drop trigger if exists deliveries_rotate_chat_session on logistics.deliveries;
create trigger deliveries_rotate_chat_session
before update of assigned_driver_id on logistics.deliveries
for each row execute function logistics.rotate_delivery_chat_session();

create table logistics.delivery_chat_presence (
  delivery_id uuid not null references logistics.deliveries (id) on delete cascade,
  user_id uuid not null references identity.users (id) on delete cascade,
  chat_session_id uuid not null,
  last_seen_at timestamptz not null default now(),
  typing_until timestamptz,
  primary key (delivery_id, user_id)
);

create index delivery_chat_presence_session_idx
  on logistics.delivery_chat_presence (delivery_id, chat_session_id, last_seen_at desc);

alter table logistics.delivery_chat_presence enable row level security;
-- No direct client access. Presence and receipts are managed by authenticated
-- server actions after checking the sender or currently assigned rider.


-- Signed-in users can add a public profile photo used in customer/rider chat.
alter table identity.users add column profile_photo_path text;

do $migration$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    raise notice 'no storage schema here; user photo storage is configured on Supabase only';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('user-photos', 'user-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update
    set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  execute $p$
    create policy user_photos_insert_own on storage.objects for insert to authenticated
    with check (bucket_id = 'user-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  $p$;
  execute $p$
    create policy user_photos_update_own on storage.objects for update to authenticated
    using (bucket_id = 'user-photos' and (storage.foldername(name))[1] = auth.uid()::text)
    with check (bucket_id = 'user-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  $p$;
  execute $p$
    create policy user_photos_delete_own on storage.objects for delete to authenticated
    using (bucket_id = 'user-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  $p$;
end
$migration$;
