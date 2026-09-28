import "server-only";
import type { Tx } from "@/platform/db";
import { NotFoundError } from "@/platform/errors";
import type { DeliveryEvent, DeliveryStatus } from "./delivery-machine";

/** Move a delivery along one named edge of the state machine (the database re-checks it). */
export async function transition(tx: Tx, deliveryId: string, event: DeliveryEvent, set: { assignedDriverId?: string | null; assignedVehicleId?: string | null; status: DeliveryStatus }, reason?: string) {
  await tx`select set_config('app.transition_event', ${event}, true), set_config('app.transition_reason', ${reason ?? ""}, true)`;
  if (set.assignedDriverId !== undefined) {
    await tx`
      update logistics.deliveries
      set status = ${set.status}, assigned_driver_id = ${set.assignedDriverId}, assigned_vehicle_id = ${set.assignedVehicleId ?? null}, version = version + 1
      where id = ${deliveryId}`;
  } else {
    await tx`update logistics.deliveries set status = ${set.status}, version = version + 1 where id = ${deliveryId}`;
  }
  await tx`select set_config('app.transition_event', '', true), set_config('app.transition_reason', '', true)`;
}

export type Locked = { id: string; organization_id: string; status: DeliveryStatus; assigned_driver_id: string | null; reference: string };

export async function lockDelivery(tx: Tx, reference: string): Promise<Locked> {
  const [d] = await tx<Locked[]>`
    select id, organization_id, status, assigned_driver_id, reference from logistics.deliveries
    where reference = ${reference} for update`;
  if (!d) throw NotFoundError("delivery");
  return d;
}
