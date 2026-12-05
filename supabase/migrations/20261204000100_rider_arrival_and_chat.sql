-- Rider arrival SLA and delivery-scoped customer/rider chat.
-- The server cron worker enforces deadlines; browser timers are display-only.

alter table logistics.delivery_assignments
  add column accepted_at timestamptz,
  add column on_way_at timestamptz,
  add column arrival_deadline_at timestamptz;

update logistics.delivery_assignments
set accepted_at = coalesce(responded_at, offered_at),
    arrival_deadline_at = coalesce(responded_at, offered_at) + interval '30 minutes'
where status = 'accepted';

create index delivery_assignments_arrival_deadline_idx
  on logistics.delivery_assignments (arrival_deadline_at)
  where status = 'accepted';

alter table logistics.delivery_events
  drop constraint if exists delivery_events_kind_check;

alter table logistics.delivery_events
  add constraint delivery_events_kind_check
  check (kind in (
    'driver_approaching_pickup', 'driver_approaching_dropoff', 'call_attempt',
    'sms_sent', 'note', 'reschedule_requested', 'location_confirmed',
    'driver_on_way', 'rider_arrival_missed'
  ));

create table logistics.delivery_chat_messages (
  id uuid primary key default platform.uuid_generate_v7(),
  delivery_id uuid not null references logistics.deliveries (id) on delete cascade,
  sender_user_id uuid not null references identity.users (id),
  body text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index delivery_chat_messages_delivery_idx
  on logistics.delivery_chat_messages (delivery_id, created_at, id);

alter table logistics.delivery_chat_messages enable row level security;
-- No client-side table access: all reads and writes go through authenticated,
-- server-side services which verify the customer or currently assigned rider.
