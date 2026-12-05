import type { Metadata } from "next";
import { getActor } from "@/modules/identity/server";
import { platformCityScope } from "@/modules/access";
import { db } from "@/platform/db";
import { Alert, Card } from "@/ui";

export const metadata: Metadata = { title: "Admin activity" };
type AuditRow = { id: string; occurred_at: Date; actor_type: string; actor_name: string | null; action: string; resource_type: string; resource_id: string | null; organization_name: string | null; reason: string | null; before_state: unknown; after_state: unknown; request_id: string | null };

export default async function OpsActivityPage() {
  const actor = await getActor();
  if (!actor) return null;
  const scope = platformCityScope(actor, "platform.audit.view");
  if (scope === "none") return <Alert tone="info">Your role does not include the admin activity history.</Alert>;
  const cityIds = scope === "all" ? [] : scope;
  const allCities = scope === "all";
  const sql = db();
  const rows = await sql<AuditRow[]>`
    select a.id::text, a.occurred_at, a.actor_type, coalesce(u.display_name, a.actor_type) as actor_name,
      a.action, a.resource_type, a.resource_id::text, o.display_name as organization_name, a.reason,
      a.before_state, a.after_state, a.request_id
    from platform.audit_log a left join identity.users u on u.id = a.actor_id
    left join org.organizations o on o.id = a.organization_id
    where (${allCities} or exists (select 1 from org.vendor_branches b where b.organization_id = a.organization_id and b.city_id = any(${sql.array(cityIds)}::uuid[])))
    order by a.occurred_at desc limit 100`;
  const date = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });
  return <div className="flex flex-col gap-4">
    <div><h1 className="text-2xl font-bold">Admin activity</h1><p className="text-sm text-fg-muted">Read-only history of recorded changes. Showing the latest 100 events.</p></div>
    {rows.length === 0 ? <Card><p className="text-sm text-fg-muted">No recorded activity yet.</p></Card> : <ol className="flex flex-col gap-2">
      {rows.map((row) => <li key={row.id}><details className="rounded-[var(--radius-lg)] border border-border bg-bg p-4">
        <summary className="cursor-pointer"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{row.action.replaceAll(".", " ")}</strong><time className="text-xs text-fg-muted">{date.format(row.occurred_at)}</time></div>
          <p className="mt-1 text-sm text-fg-muted">{row.actor_name} · {row.resource_type}{row.resource_id ? " · " + row.resource_id : ""}{row.organization_name ? " · " + row.organization_name : ""}</p></summary>
        <div className="mt-3 grid gap-3 border-t border-border pt-3 text-sm">
          {row.reason && <p><strong>Reason:</strong> {row.reason}</p>}
          {row.request_id && <p className="text-xs text-fg-muted">Request: {row.request_id}</p>}
          {row.before_state !== null && <div><p className="font-semibold">Before</p><pre className="mt-1 overflow-x-auto rounded bg-surface p-2 text-xs">{JSON.stringify(row.before_state, null, 2)}</pre></div>}
          {row.after_state !== null && <div><p className="font-semibold">After</p><pre className="mt-1 overflow-x-auto rounded bg-surface p-2 text-xs">{JSON.stringify(row.after_state, null, 2)}</pre></div>}
        </div>
      </details></li>)}
    </ol>}
  </div>;
}