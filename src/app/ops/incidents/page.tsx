import type { Metadata } from "next";
import Link from "next/link";
import { getActor } from "@/modules/identity/server";
import { listDeliveriesForOps, type OpsDelivery } from "@/modules/logistics/server";
import { formatPhoneNational } from "@/platform/phone";
import { DeliveryStatusBadge, Card } from "@/ui";
import { AutoRefresh } from "../../_components/action-button";
import { DeliveryHelp } from "../_components/delivery-help";

export const metadata: Metadata = { title: "Delivery incidents" };
const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short", timeZone: "Africa/Lagos" });

/** Operational triage only. Payment and refund cases stay in the finance area. */
function incidentReason(d: OpsDelivery): string | null {
  if (d.codesLocked) return "Locked after wrong delivery codes";
  if (d.status === "searching_for_driver" && d.minutesInStatus >= 15) return `No rider for ${d.minutesInStatus} min`;
  if (d.status === "failed") return "Delivery failed";
  return null;
}

export default async function OpsIncidentsPage() {
  const actor = await getActor();
  if (!actor) return null;
  const [open, today] = await Promise.all([listDeliveriesForOps(actor, "open"), listDeliveriesForOps(actor, "today")]);
  const incidents = [...new Map([...open, ...today].filter((d) => incidentReason(d) !== null).map((d) => [d.reference, d])).values()]
    .sort((a, b) => Number(Boolean(incidentReason(b))) - Number(Boolean(incidentReason(a))) || b.minutesInStatus - a.minutesInStatus);
  return <div className="flex flex-col gap-4">
    <AutoRefresh seconds={20} />
    <div><h1 className="text-2xl font-bold">Delivery incidents</h1><p className="text-sm text-fg-muted">Delayed, failed and code-locked deliveries. Refreshes every 20 seconds.</p></div>
    <Card className="flex items-center justify-between"><span className="text-sm text-fg-muted">Cases needing review</span><strong className="text-2xl tabular-nums">{incidents.length}</strong></Card>
    {incidents.length === 0 ? <Card><p className="text-sm text-fg-muted">No delivery incidents need attention right now.</p></Card> : <ul className="flex flex-col gap-3">
      {incidents.map((d) => <Incident key={d.reference} d={d} />)}
    </ul>}
  </div>;
}

function Incident({ d }: { d: OpsDelivery }) {
  return <li><details className="rounded-[var(--radius-lg)] border border-danger/40 bg-bg">
    <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 p-4">
      <span className="flex min-w-0 flex-col gap-1"><strong>{d.businessName} → {d.recipientName}</strong><span className="text-sm text-fg-muted">{d.reference} · {d.pickupArea} to {d.dropoffArea} · {d.city} · {time.format(d.createdAt)}</span><span className="text-sm font-semibold text-danger">{incidentReason(d)}</span></span>
      <span className="flex flex-col items-end gap-1"><DeliveryStatusBadge status={d.status} /><span className="text-xs text-fg-muted">{d.minutesInStatus} min in this step</span></span>
    </summary>
    <div className="flex flex-col gap-3 border-t border-border p-4 text-sm"><div className="grid gap-3 sm:grid-cols-2">
      <p><span className="text-fg-muted">Customer</span><br /><strong>{d.recipientName}, {formatPhoneNational(d.recipientPhone)}</strong></p>
      <p><span className="text-fg-muted">Rider</span><br /><strong>{d.riderName || "Not assigned"}{d.riderPhone ? ", " + formatPhoneNational(d.riderPhone) : ""}</strong></p>
    </div><Link href={`/ops/lookup/${d.reference}`} className="font-semibold text-primary">Full details and history →</Link><DeliveryHelp reference={d.reference} canCancel={["pending", "searching_for_driver", "assigned", "at_pickup"].includes(d.status)} canRelease={d.status === "assigned" || d.status === "at_pickup"} canUnlock={d.codesLocked} /></div>
  </details></li>;
}
