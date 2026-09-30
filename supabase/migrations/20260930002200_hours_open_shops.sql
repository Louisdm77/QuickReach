-- Opening hours now decide when a shop is open (the open/close switch is gone),
-- so a shop with no hours would be closed. Shops already selling get
-- Monday to Saturday, 8am to 8pm, which they can change on the Products tab.
insert into org.shop_hours (organization_id, weekday, opens_at, closes_at)
select v.organization_id, d.weekday, time '08:00', time '20:00'
from org.vendors v
cross join (values (1), (2), (3), (4), (5), (6)) as d (weekday)
where v.sells_on_marketplace
  and not exists (select 1 from org.shop_hours h where h.organization_id = v.organization_id)
on conflict do nothing;

-- Riders' public profile links were taken out again (not needed).
alter table fleet.drivers drop column if exists public_code;
