-- Delivery-scoped, private voice calls between the sender/customer and current rider.
create table logistics.delivery_voice_calls (
  id uuid primary key default platform.uuid_generate_v7(),
  delivery_id uuid not null references logistics.deliveries (id) on delete cascade,
  caller_user_id uuid not null references identity.users (id),
  callee_user_id uuid not null references identity.users (id),
  room_name text not null unique,
  status text not null default 'ringing'
    check (status in ('ringing', 'accepted', 'declined', 'missed', 'ended')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  ended_at timestamptz,
  check (caller_user_id <> callee_user_id)
);

create unique index delivery_voice_calls_one_active_per_delivery_idx
  on logistics.delivery_voice_calls (delivery_id)
  where status in ('ringing', 'accepted');

create index delivery_voice_calls_delivery_created_idx
  on logistics.delivery_voice_calls (delivery_id, created_at desc);

alter table logistics.delivery_voice_calls enable row level security;
-- No direct client access. Call state and LiveKit tokens are issued only by
-- server actions after verifying the signed-in sender/customer or assigned rider.
