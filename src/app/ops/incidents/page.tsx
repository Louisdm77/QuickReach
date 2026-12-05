import type { Metadata } from "next";
import { getActor } from "@/modules/identity/server";
import { listDeliveriesForOps, type OpsDelivery } from "@/modules/logistics/server";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { DeliveryStatusBadge, Card } from "@/ui";
import { AutoRefresh } from "../../_components/action-button";
import { DeliveryHelp } from "../_components/delivery-help";

export const metadata: Metadata = { title: "Delivery incidents" };
const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short", timeZone: "Africa/Lagos" });

/** Triage queue derived from existing delivery state; no new workflow or status is introduced. */
export default async function OpsIncidentsPage() {
  const actor = await getActor();
  if (!actor) return null;
  const [open, today] = await Promise.all([listDeliveriesForOps(actor, "open"), listDeliveriesForOps(actor, "today")]);
  const incidents = [...new Map([...open, ...today].filter((d) => Boolean(d.needsAttention) || d.status === "failed" || d.payment === "refund_failed").map((d) => [d.reference, d])).values()]
    .sort((a, b) => Number(Boolean(b.needsAttention)) - Number(Boolean(a.needsAttention)) || b.minutesInStatus - a.minutesInStatus);
  return <div className="flex flex-col gap-4">
    <AutoRefresh seconds={20} />
    <div><h1 className="text-2xl font-bold">Delivery incidents</h1><p className="text-sm text-fg-muted">Flagged deliveries, failed deliveries and failed refunds. Refreshes every 20 seconds.</p></div>
    <Card className="flex items-center justify-between"><span className="text-sm text-fg-muted">Cases needing review</span><strong className="text-2xl tabular-nums">{incidents.length}</strong></Card>
    {incidents.length === 0 ? <Card><p className="text-sm text-fg-muted">No delivery incidents need attention right now.</p></Card> : <ul className="flex flex-col gap-3">
      {incidents.map((d) => <Incident key={d.reference} d={d} />)}
    </ul>}
  </div>;
}

function Incident({ d }: { d: OpsDelivery }) {
  return <li><details className="rounded-[var(--radius-lg)] border border-danger/40 bg-bg">
    <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 p-4">
      <span className="flex min-w-0 flex-col gap-1"><strong>{d.businessName} → {d.recipientName}</strong><span className="text-sm text-fg-muted">{d.reference} · {d.pickupArea} to {d.dropoffArea} · {d.city} · {time.format(d.createdAt)}</span>{d.needsAttention && <span className="text-sm font-semibold text-danger">{d.needsAttention}</span>}</span>
      <span className="flex flex-col items-end gap-1"><DeliveryStatusBadge status={d.status} /><span className="text-xs text-fg-muted">{d.minutesInStatus} min in this step</span>{d.payment === "refund_failed" && <span className="text-xs font-bold text-danger">Refund failed</span>}</span>
    </summary>
    <div className="flex flex-col gap-3 border-t border-border p-4 text-sm"><div className="grid gap-3 sm:grid-cols-2">
      <p><span className="text-fg-muted">Customer</span><br /><strong>{d.recipientName}, {formatPhoneNational(d.recipientPhone)}</strong></p>
      <p><span className="text-fg-muted">Rider</span><br /><strong>{d.riderName || "Not assigned"}{d.riderPhone ? ", " + formatPhoneNational(d.riderPhone) : ""}</strong></p>
      <p><span className="text-fg-muted">Delivery fee</span><br /><strong>{format(fromDto(d.fee))}</strong></p>
      <p><span className="text-fg-muted">Rider share</span><br /><strong>{d.riderPay ? format(fromDto(d.riderPay)) : "Not set"}</strong></p>
    </div><DeliveryHelp reference={d.reference} canCancel={["pending", "searching_for_driver", "assigned", "at_pickup"].includes(d.status)} canRelease={d.status === "assigned" || d.status === "at_pickup"} canUnlock={d.codesLocked} /></div>
  </details></li>;
}