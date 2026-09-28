import "server-only";
import type { JSONValue } from "postgres";
import type { Tx } from "../db";

/**
 * Audit log and domain events, written inside the caller's transaction so they
 * exist if and only if the change they describe was committed.
 */
export type AuditEntry = {
  actorType?: "user" | "driver" | "api_key" | "system" | "webhook";
  actorId: string | null;
  organizationId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  reason?: string | null;
  before?: JSONValue;
  after?: JSONValue;
};

export async function recordAudit(tx: Tx, entry: AuditEntry): Promise<void> {
  await tx`
    insert into platform.audit_log
      (actor_type, actor_id, organization_id, action, resource_type, resource_id, reason, before_state, after_state, request_id)
    values (${entry.actorType ?? "user"}, ${entry.actorId}, ${entry.organizationId}, ${entry.action}, ${entry.resourceType},
            ${entry.resourceId}, ${entry.reason ?? null},
            ${entry.before === undefined ? null : tx.json(entry.before)},
            ${entry.after === undefined ? null : tx.json(entry.after)},
            platform.current_request_id())`;
}

/** Queue a domain event (e.g. "organization.approved") for notifications and integrations. Returns its id. */
export async function emitEvent(
  tx: Tx,
  event: { type: string; aggregateType: string; aggregateId: string; organizationId: string | null; payload?: JSONValue },
): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into platform.outbox_events (event_type, aggregate_type, aggregate_id, organization_id, payload, request_id)
    values (${event.type}, ${event.aggregateType}, ${event.aggregateId}, ${event.organizationId},
            ${tx.json(event.payload ?? {})}, platform.current_request_id())
    returning id`;
  return row!.id;
}
