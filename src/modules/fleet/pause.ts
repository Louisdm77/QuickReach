import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { queuePush } from "@/modules/notifications/server";
import { withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";

const ACTIVE_JOB = ["assigned", "at_pickup", "picked_up", "in_transit", "returning"];

/**
 * Pause an approved rider (no new jobs, taken offline) or resume them. A rider
 * in the middle of a delivery can't be paused until it is finished or handed
 * to another rider. Paused riders keep their earnings and can still withdraw.
 * Needs platform.drivers.suspend for the rider's city (fresh authenticator code); audited.
 */
export async function setRiderPaused(actor: Actor, driverId: string, paused: boolean, reasonInput: string, requestId: string): Promise<void> {
  const reason = reasonInput.trim();
  if (reason.length < 5 || reason.length > 300) throw ValidationError("rider.pause_reason", "Give a short reason (5 to 300 characters).", [{ field: "reason", issue: "Required." }]);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [d] = await tx<{ id: string; status: string; home_city_id: string; user_id: string }[]>`
      select id, status, home_city_id, user_id from fleet.drivers where id = ${driverId} for update`;
    if (!d) throw NotFoundError("driver");
    authorize(actor, "platform.drivers.suspend", { cityId: d.home_city_id });
    if (paused && d.status !== "active") throw ConflictError("rider.not_active", d.status === "suspended" ? "This rider is already paused." : "Only approved riders can be paused.");
    if (!paused && d.status !== "suspended") throw ConflictError("rider.not_paused", "This rider isn't paused.");
    if (paused) {
      const [job] = await tx<{ reference: string }[]>`
        select reference from logistics.deliveries where assigned_driver_id = ${d.id} and status = any(${ACTIVE_JOB}::text[]) limit 1`;
      if (job) throw ConflictError("rider.has_active_job", `This rider is on delivery ${job.reference}. Wait until it's finished, or give it to another rider on Deliveries, then pause them.`);
      await tx`update fleet.driver_availability set state = 'offline', changed_at = now() where driver_id = ${d.id}`;
    }
    await tx`update fleet.drivers set status = ${paused ? "suspended" : "active"}, suspended_reason = ${paused ? reason : null} where id = ${d.id}`;
    const action = paused ? "rider.paused" : "rider.resumed";
    await recordAudit(tx, { actorId: actor.userId, organizationId: null, action, resourceType: "driver", resourceId: d.id, reason, before: { status: d.status }, after: { status: paused ? "suspended" : "active" } });
    const eventId = await emitEvent(tx, { type: action, aggregateType: "driver", aggregateId: d.id, organizationId: null });
    await queuePush(tx, {
      userIds: [d.user_id],
      template: action,
      sourceEventId: eventId,
      message: paused
        ? { title: "Your rider account is paused", body: "You won't get new jobs for now. Your earnings are safe and you can still withdraw them. Call Dehlivar for details.", url: "/rider" }
        : { title: "You can ride again", body: "Your rider account is active again. Go online to get jobs.", url: "/rider" },
    });
  });
}
