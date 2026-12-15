-- Printed gift-note capability belongs to each physical branch, not the whole vendor.
alter table org.vendor_branches
  add column if not exists supports_gift_notes boolean not null default false;

-- Preserve the existing shop-level choice as the initial setting for current branches.
update org.vendor_branches b
set supports_gift_notes = v.supports_gift_notes
from org.vendors v
where v.organization_id = b.organization_id
  and v.supports_gift_notes = true
  and b.supports_gift_notes = false;

comment on column org.vendor_branches.supports_gift_notes is
  'Whether this physical branch can print and attach customer gift messages.';
