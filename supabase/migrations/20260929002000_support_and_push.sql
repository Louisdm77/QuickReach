-- Help and support, and phone notifications.
--
-- 1. platform.settings: small settings QuickReach staff change in the app
--    (the support phone, WhatsApp and email), and the app's own key pair for
--    phone notifications. Only the server reads it: row level security is on
--    with no policies.
-- 2. engagement.push_subscriptions: each phone or computer that said yes to
--    notifications (the browser's push address and its two keys).
-- 3. Support tickets remember when the requester last read them, and when the
--    last message was, for the "new reply" marker and sorting.

create table platform.settings (
  key text primary key check (key ~ '^[a-z0-9_.]+$'),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references identity.users (id)
);
alter table platform.settings enable row level security;

create table engagement.push_subscriptions (
  id uuid primary key default platform.uuid_generate_v7(),
  user_id uuid not null references identity.users (id),
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) between 40 and 200),
  auth text not null check (char_length(auth) between 10 and 100),
  user_agent text check (char_length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failures integer not null default 0 check (failures >= 0)
);
create index push_subscriptions_user_idx on engagement.push_subscriptions (user_id);
alter table engagement.push_subscriptions enable row level security;
create policy push_subscriptions_read on engagement.push_subscriptions for select to authenticated using (user_id = auth.uid());

alter table engagement.support_tickets
  add column requester_seen_at timestamptz,
  add column last_message_at timestamptz not null default now();
create index support_tickets_last_message_idx on engagement.support_tickets (last_message_at desc);
