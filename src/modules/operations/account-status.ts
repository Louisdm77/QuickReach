import "server-only";
import { authorize, type Actor } from "@/modules/access";
import { withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";

export type ManagedAccountStatus = "active" | "suspended";

/** Only unrestricted super-admins receive this permission; recent MFA is required. */
export async function setAccountStatus(actor: Actor, userId: string, nextStatus: ManagedAccountStatus, reasonInput: string, requestId: string): Promise<void> {
  authorize(actor, "platform.users.manage");
  const reason = reasonInput.trim();
  if (reason.length < 10 || reason.length > 500) {
    throw ValidationError("account.status_reason", "Enter a reason between 10 and 500 characters.", [{ field: "reason", issue: "Enter a reason between 10 and 500 characters." }]);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    throw ValidationError("account.invalid_id", "That account could not be found.");
  }
  if (actor.userId === userId) throw ConflictError("account.self_change", "You cannot suspend or reinstate your own account.");

  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [target] = await tx<{ id: string; status: string }[]>`select id, status from identity.users where id = ${userId} for update`;
    if (!target) throw NotFoundError("account");
    if (target.status === "deleted") throw ConflictError("account.deleted", "Deleted accounts cannot be changed.");
    if (target.status === nextStatus) throw ConflictError("account.status_unchanged", nextStatus === "suspended" ? "This account is already suspended." : "This account is already active.");
    if (target.status !== "active" && target.status !== "suspended") throw ConflictError("account.invalid_status", "This account cannot be changed from its current status.");

    await tx`update identity.users set status = ${nextStatus} where id = ${userId}`;
    await recordAudit(tx, {
      actorId: actor.userId, organizationId: null,
      action: nextStatus === "suspended" ? "account.suspended" : "account.reinstated",
      resourceType: "user", resourceId: userId, reason,
      before: { status: target.status }, after: { status: nextStatus },
    });
  });
}
