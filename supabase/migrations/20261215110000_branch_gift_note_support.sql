-- Printed gift-note capability belongs to each physical branch, not the whole vendor.
-- New and existing branches default to off: each branch must explicitly confirm it can print notes.
alter table org.vendor_branches
  add column if not exists supports_gift_notes boolean not null default false;

comment on column org.vendor_branches.supports_gift_notes is
  'Whether this physical branch can print and attach customer gift messages.';
