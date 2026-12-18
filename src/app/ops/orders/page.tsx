import type { Metadata } from "next";
import Link from "next/link";
import { getActor } from "@/modules/identity/server";
import { listOrdersForOps, type OpsOrder } from "@/modules/orders/server";
import { format, fromDto } from "@/platform/money";
import { Alert } from "@/ui";
import { AutoRefresh } from "../../_components/action-button";
import { chooseTab } from "../_components/queue-tabs";
import { CancelOverdueOrderForm } from "./cancel-form";

export const metadata: Metadata = { title: "Orders" };

const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const clock = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

const STATUS: Record<string, string> = {
  pending: "Waiting for the shop",
  confirmed: "Accepted",
  preparing: "Being prepared",
  ready: "Ready",
  fulfilled: "Completed",
  cancelled: "Cancelled",
  partially_refunded: "Partly refunded",
  refunded: "Refunded",
  disputed: "Disputed",
};
const PAYMENT: Record<OpsOrder["payment"], string> = {
  unpaid: "Not paid",
  paid: "Paid",
  refund_pending: "Refund on its way",
  refunded: "Refunded",
  refund_failed: "Refund failed",
  partly_refunded: "Partly refunded",
};

/** Shop orders, so staff can see what is waiting and where money stands, and cancel and refund an overdue paid one. */
export default async function OpsOrdersPage({ searchParams }: PageProps<"/ops/orders">) {
  const actor = await getActor();
  if (!actor) return null;
  let open: OpsOrder[];
  let today: OpsOrder[];
  try {
    [open, today] = await Promise.all([listOrdersForOps(actor, "open"), listOrdersForOps(actor, "today")]);
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include shop orders.</Alert>;
  }
  const { view: raw } = await searchParams;
  const view = chooseTab(raw, { open: open.length, today: today.length }, ["open", "today"] as const);
  const orders = view === "open" ? open : today;
  const attention = orders.filter((o) => o.needsAttention);
  const rest = orders.filter((o) => !o.needsAttention);

  return (
    <>
      <AutoRefresh seconds={30} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Orders</h1>
        <div className="flex gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-1 text-sm font-semibold">
          <Link href="/ops/orders?view=open" className={`rounded-[var(--radius-sm)] px-3 py-1.5 ${view === "open" ? "bg-primary text-primary-fg" : "text-fg-muted"}`}>
            In progress ({open.length})
          </Link>
          <Link href="/ops/orders?view=today" className={`rounded-[var(--radius-sm)] px-3 py-1.5 ${view === "today" ? "bg-primary text-primary-fg" : "text-fg-muted"}`}>
            Last 24 hours ({today.length})
          </Link>
        </div>
      </div>
      <p className="text-sm text-fg-muted">
        Shop orders, updating every 30 seconds. Paid orders a shop doesn&apos;t accept within 15 minutes are cancelled and refunded automatically; if one is overdue and still here, you can cancel and refund it yourself (needs refund permission and a fresh authenticator code). Deliveries for
        these orders are on the Deliveries page; refunds after handover are decided from the customer&apos;s Support conversation.
      </p>

      {orders.length === 0 && (
        <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-6 text-center text-fg-muted">
          {view === "open" ? "No shop orders in progress." : "No shop orders in the last 24 hours."}
        </p>
      )}
      {attention.length > 0 && <List title={`Needs your attention (${attention.length})`} items={attention} highlight />}
      {rest.length > 0 && <List title={attention.length > 0 ? "Everything else" : `${rest.length} orders`} items={rest} />}
    </>
  );
}

function List({ title, items, highlight = false }: { title: string; items: OpsOrder[]; highlight?: boolean }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className={`text-sm font-semibold uppercase tracking-wide ${highlight ? "text-danger" : "text-fg-muted"}`}>{title}</h2>
      <ul className="flex flex-col gap-2">
        {items.map((o) => (
          <li key={o.reference} className={`flex flex-col rounded-[var(--radius-lg)] border bg-bg text-sm ${highlight ? "border-danger/40" : "border-border"}`}>
            <Link
              href={`/ops/lookup/${o.reference}`}
              className="flex flex-col gap-1 rounded-[var(--radius-lg)] p-4 transition-colors hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-mono font-semibold">{o.reference}</span>
                <span className="font-bold tabular-nums">{format(fromDto(o.total))}</span>
              </span>
              <span>
                <span className="font-semibold">{o.shop}</span> · {o.branch}, {o.city} · {o.fulfillmentMethod === "pickup" ? "Collection" : "Delivery"} · for {o.customer}
              </span>
              <span className="text-fg-muted">
                {STATUS[o.status] ?? o.status} · {PAYMENT[o.payment]} · placed {time.format(o.placedAt)}
                {o.acceptBy ? ` · shop must accept by ${clock.format(o.acceptBy)}` : ""}
              </span>
              {o.cancelReason && <span className="text-fg-muted">Reason: {o.cancelReason}</span>}
              {o.needsAttention && <span className="font-semibold text-danger">{o.needsAttention}</span>}
              <span className="text-xs font-semibold text-primary">View details →</span>
            </Link>
            {o.overdue && (
              <div className="border-t border-border px-4 pb-4">
                <CancelOverdueOrderForm reference={o.reference} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
