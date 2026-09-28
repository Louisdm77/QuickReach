import "server-only";
import { queueSms } from "@/modules/notifications/server";
import type { Tx } from "@/platform/db";

/** Riders get at most one "new job" text in this many minutes. */
const RIDER_ALERT_GAP_MIN = 10;

/**
 * A delivery has just gone to riders: text the customer (tracking link and
 * delivery code) and alert online riders in the city who are free.
 */
export async function notifyDeliveryReleased(tx: Tx, deliveryId: string, sourceEventId: string): Promise<void> {
  const [d] = await tx<{ organization_id: string; city_id: string; phone: string; area: string | null; line1: string }[]>`
    select d.organization_id, d.city_id, x.contact_phone_e164 as phone, p.area, p.line1
    from logistics.deliveries d
    join logistics.delivery_stops x on x.delivery_id = d.id and x.kind = 'dropoff'
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    where d.id = ${deliveryId}`;
  if (!d) return;
  await queueSms(tx, { template: "delivery.customer_on_the_way", phone: d.phone, organizationId: d.organization_id, sourceEventId, variables: { deliveryId } });
  await alertFreeRiders(tx, deliveryId, sourceEventId);
}

/**
 * Text online riders in the city who are free that a job is waiting (at most
 * one such text per rider every few minutes). Riders who already said no to
 * this job are left out.
 */
export async function alertFreeRiders(tx: Tx, deliveryId: string, sourceEventId: string): Promise<void> {
  const [d] = await tx<{ city_id: string; area: string | null; line1: string }[]>`
    select d.city_id, p.area, p.line1 from logistics.deliveries d
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    where d.id = ${deliveryId}`;
  if (!d) return;
  const riders = await tx<{ user_id: string; phone: string }[]>`
    select dr.user_id, dr.contact_phone_e164 as phone
    from fleet.drivers dr
    join fleet.driver_availability a on a.driver_id = dr.id and a.state = 'online'
    where dr.status = 'active' and dr.home_city_id = ${d.city_id} and dr.contact_phone_e164 is not null
      and not exists (select 1 from logistics.deliveries j where j.assigned_driver_id = dr.id
                      and j.status in ('assigned', 'at_pickup', 'picked_up', 'in_transit'))
      and not exists (select 1 from engagement.notifications n where n.recipient_user_id = dr.user_id
                      and n.template_code = 'rider.new_job' and n.created_at > now() - make_interval(mins => ${RIDER_ALERT_GAP_MIN}))
      and not exists (select 1 from logistics.delivery_assignments a where a.delivery_id = ${deliveryId} and a.driver_id = dr.id
                      and a.status in ('released', 'declined'))
    limit 50`;
  for (const r of riders) {
    await queueSms(tx, { template: "rider.new_job", phone: r.phone, userId: r.user_id, sourceEventId, variables: { area: d.area ?? d.line1 } });
  }
}

/** The rider has the package: tell the customer it's on the way. */
export async function notifyPickedUp(tx: Tx, deliveryId: string, sourceEventId: string): Promise<void> {
  const [d] = await tx<{ organization_id: string; phone: string }[]>`
    select d.organization_id, x.contact_phone_e164 as phone from logistics.deliveries d
    join logistics.delivery_stops x on x.delivery_id = d.id and x.kind = 'dropoff' where d.id = ${deliveryId}`;
  if (d) await queueSms(tx, { template: "delivery.customer_picked_up", phone: d.phone, organizationId: d.organization_id, sourceEventId, variables: { deliveryId } });
}
