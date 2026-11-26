import type { Metadata } from "next";
import Link from "next/link";
import { getActor } from "@/modules/identity/server";
import { listDeliveriesForOps, type OpsDelivery } from "@/modules/logistics/server";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { DeliveryStatusBadge } from "@/ui";
import { AutoRefresh } from "../../_components/action-button";
import { DeliveryHelp } from "../_components/delivery-help";
import { chooseTab } from "../_components/queue-tabs";
import { sendTextsSoon } from "../../_lib/send-texts";

export const metadata: Metadata = { title: "Deliveries" };

const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short", timeZone: "Africa/Lagos" });

export default async function OpsDeliveriesPage({ searchParams }: PageProps<"/ops/deliveries">) {
  sendTextsSoon(); // also retries any texts that failed earlier
  const actor = await getActor();
  if (!actor) return null;
  const { view: raw } = await searchParams;
  const [open, today] = await Promise.all([listDeliveriesForOps(actor, "open"), listDeliveriesForOps(actor, "today")]);
  const view = chooseTab(raw, { open: open.length, today: today.length }, ["open", "today"] as const);
  const deliveries = view === "open" ? open : today;
  const attention = deliveries.filter((d) => d.needsAttention);
  const rest = deliveries.filter((d) => !d.needsAttention);

  return (
    <>
      <AutoRefresh seconds={20} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Deliveries</h1>
        <div className="flex gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-1 text-sm font-semibold">
          <Link href="/ops/deliveries?view=open" className={`rounded-[var(--radius-sm)] px-3 py-1.5 ${view === "open" ? "bg-primary text-primary-fg" : "text-fg-muted"}`}>
            Happening now ({open.length})
          </Link>
          <Link href="/ops/deliveries?view=today" className={`rounded-[var(--radius-sm)] px-3 py-1.5 ${view === "today" ? "bg-primary text-primary-fg" : "text-fg-muted"}`}>
            Last 24 hours ({today.length})
          </Link>
        </div>
      </div>
      <p className="text-sm text-fg-muted">Updates by itself every 20 seconds.</p>

      {deliveries.length === 0 && (
        <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-6 text-center text-fg-muted">
          {view === "open" ? "No deliveries happening right now." : "No deliveries in the last 24 hours."}
        </p>
      )}
      {attention.length > 0 && <List title={`Needs your attention (${attention.length})`} items={attention} highlight />}
      {rest.length > 0 && <List title={attention.length > 0 ? "Everything else" : `${rest.length} deliveries`} items={rest} />}
    </>
  );
}

function List({ title, items, highlight = false }: { title: string; items: OpsDelivery[]; highlight?: boolean }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className={`text-sm font-semibold uppercase tracking-wide ${highlight ? "text-danger" : "text-fg-muted"}`}>{title}</h2>
      <ul className="flex flex-col gap-2">
        {items.map((d) => (
          <li key={d.reference}>
            <details className={`rounded-[var(--radius-lg)] border bg-bg ${highlight ? "border-danger/50" : "border-border"}`}>
              <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 p-4">
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold">
                    {d.businessName} → {d.recipientName}
                  </span>
                  <span className="text-sm text-fg-muted">
                    {d.pickupArea} to {d.dropoffArea} · {d.city} · {time.format(d.createdAt)}
                  </span>
                  {d.needsAttention && <span className="text-sm font-semibold text-danger">{d.needsAttention}</span>}
                </span>
                <span className="flex flex-col items-end gap-1">
                  <span className="text-base font-bold tabular-nums">{format(fromDto(d.fee))}</span>
                  <DeliveryStatusBadge status={d.status} />
                  <PaymentBadge payment={d.payment} />
                  <span className="text-xs text-fg-muted">{d.minutesInStatus} min in this step</span>
                </span>
              </summary>
              <div className="flex flex-col gap-4 border-t border-border p-4 text-sm">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Info label="Reference" value={d.reference} />
                  <Info label="Customer" value={`${d.recipientName}, ${formatPhoneNational(d.recipientPhone)}`} />
                  <Info label="Rider" value={d.riderName ? `${d.riderName}${d.riderPhone ? `, ${formatPhoneNational(d.riderPhone)}` : ""}` : "None yet"} />
                  <Info label="Fee" value={format(fromDto(d.fee))} />
                  <Info label="Rider gets" value={d.riderPay ? format(fromDto(d.riderPay)) : "Not set"} />
                  <Info label="Payment" value={PAYMENT_LABEL[d.payment][0]} />
                </div>
                {d.status === "delivered" && (
                  <a href={`/deliveries/${d.reference}/photo`} target="_blank" rel="noopener" className="font-bold text-primary underline">
                    See the delivery photo
                  </a>
                )}
                <DeliveryHelp
                  reference={d.reference}
                  canCancel={["pending", "searching_for_driver", "assigned", "at_pickup"].includes(d.status)}
                  canRelease={d.status === "assigned" || d.status === "at_pickup"}
                  canUnlock={d.codesLocked}
                />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

const PAYMENT_LABEL: Record<OpsDelivery["payment"], [string, string]> = {
  none: ["Settled outside the app", "bg-surface text-fg-muted"],
  unpaid: ["Not paid yet", "bg-warning/15 text-warning"],
  paid: ["Paid online", "bg-success/15 text-success"],
  refund_pending: ["Refund on its way", "bg-info/15 text-info"],
  refunded: ["Refunded", "bg-surface text-fg-muted"],
  refund_failed: ["Refund failed", "bg-danger/15 text-danger"],
};

function PaymentBadge({ payment }: { payment: OpsDelivery["payment"] }) {
  const [label, tone] = PAYMENT_LABEL[payment];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>;
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-fg-muted">{label}</p>
      <p className="font-medium">{value}</p>
    </div>
  );
}
