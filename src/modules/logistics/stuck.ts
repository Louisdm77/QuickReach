import "server-only";
import { notifyStaff } from "@/modules/notifications/server";
import { withTransaction } from "@/platform/db";
import { emitEvent } from "@/platform/events";

/** A job still without a rider after this long needs a person to look at it. */
export const STUCK_AFTER_MINUTES = 15;

/**
 * Alerts the staff in each city about jobs that have been waiting for a rider
 * too long (once per wait: a job handed back and stuck again alerts again).
 * Runs in the background sweep, at most every few minutes.
 */
export async function alertStuckDeliveries(requestId: string, limit = 20): Promise<number> {
  return withTransaction({ actorId: null, actorType: "system", requestId }, async (tx) => {
    const stuck = await tx<{ id: string; reference: string; city_id: string; organization_id: string; minutes: number }[]>`
      select d.id, d.reference, d.city_id, d.organization_id, floor(extract(epoch from now() - d.status_changed_at) / 60)::int as minutes
      from logistics.deliveries d
      where d.status = 'searching_for_driver' and d.status_changed_at < now() - make_interval(mins => ${STUCK_AFTER_MINUTES})
        and not exists (select 1 from platform.outbox_events e
                        where e.aggregate_type = 'delivery' and e.aggregate_id = d.id and e.event_type = 'delivery.stuck' and e.occurred_at >= d.status_changed_at)
      order by d.status_changed_at limit ${limit}
      for update of d skip locked`;
    for (const d of stuck) {
      const eventId = await emitEvent(tx, { type: "delivery.stuck", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference: d.reference } });
      await notifyStaff(tx, {
        permission: "platform.live_ops.view",
        cityIds: [d.city_id],
        template: "ops.delivery_stuck",
        sourceEventId: eventId,
        message: { title: `No rider yet for ${d.reference}`, body: `Waiting ${d.minutes} minutes. Find a rider or call the sender.`, url: "/ops/deliveries" },
      });
    }
    return stuck.length;
  });
}
