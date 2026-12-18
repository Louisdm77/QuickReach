import "server-only";
import { type Actor, platformCityScope } from "@/modules/access";
import { businessUserIds, queuePush } from "@/modules/notifications/server";
import { withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";

/**
 * Pause an approved business (hidden from customers, no new deliveries) or
 * resume it. Orders already placed can still be finished, and its balance can
 * still be withdrawn. Needs platform.vendors.verify for one of its cities; audited.
 */
export async function setBusinessPaused(actor: Actor, organizationId: string, paused: boolean, reasonInput: string, requestId: string): Promise<void> {
  const reason = reasonInput.trim();
  if (reason.length < 5 || reason.length > 300) throw ValidationError("organization.pause_reason", "Give a short reason (5 to 300 characters).", [{ field: "reason", issue: "Required." }]);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [org] = await tx<{ id: string; status: string; slug: string; city_ids: string[] }[]>`
      select o.id, o.status, o.slug::text as slug, array(select b.city_id from org.vendor_branches b where b.organization_id = o.id) as city_ids
      from org.organizations o where o.id = ${organizationId} for update`;
    if (!org) throw NotFoundError("organization");
    const scope = platformCityScope(actor, "platform.vendors.verify");
    const allowed = scope === "all" || (scope !== "none" && org.city_ids.some((c) => scope.includes(c)));
    if (!allowed) throw ForbiddenError("organization.pause_forbidden", { organizationId });
    if (org.slug === "personal-sends") throw ConflictError("organization.system", "This is Dehlivar's own account for personal sends and can't be paused.");
    if (paused && org.status !== "active") throw ConflictError("organization.not_active", org.status === "suspended" ? "This business is already paused." : "Only approved businesses can be paused.");
    if (!paused && org.status !== "suspended") throw ConflictError("organization.not_paused", "This business isn't paused.");
    await tx`update org.organizations set status = ${paused ? "suspended" : "active"} where id = ${org.id}`;
    const action = paused ? "organization.paused" : "organization.resumed";
    await recordAudit(tx, { actorId: actor.userId, organizationId: org.id, action, resourceType: "organization", resourceId: org.id, reason, before: { status: org.status }, after: { status: paused ? "suspended" : "active" } });
    const eventId = await emitEvent(tx, { type: action, aggregateType: "organization", aggregateId: org.id, organizationId: org.id });
    await queuePush(tx, {
      userIds: await businessUserIds(tx, org.id),
      organizationId: org.id,
      template: action,
      sourceEventId: eventId,
      message: paused
        ? { title: "Your business is paused on Dehlivar", body: "Customers can't see your shop for now. Finish any orders already placed. Call Dehlivar for details.", url: `/business/${org.slug}` }
        : { title: "Your business is live again", body: "Customers can see your shop and order again.", url: `/business/${org.slug}` },
    });
  });
}
