-- Correct vehicle ownership correlation in the authenticated read policy.
-- Drivers may read only vehicles linked to their own driver record.
-- Existing platform verification and live-ops permissions remain unchanged.

drop policy if exists vehicles_read on fleet.vehicles;

create policy vehicles_read on fleet.vehicles
for select to authenticated
using (
  exists (
    select 1
    from fleet.driver_vehicles dv
    where dv.vehicle_id = vehicles.id
      and dv.driver_id = authz.current_driver_id()
  )
  or authz.has_platform_permission('platform.drivers.verify')
  or authz.has_platform_permission('platform.live_ops.view')
);
