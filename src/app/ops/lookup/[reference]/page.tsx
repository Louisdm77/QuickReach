import type { Metadata } from "next";
import Link from "next/link";
import { getActor } from "@/modules/identity/server";
import {
  getDeliveryForOps,
  getOrderForOps,
  type OpsDeliveryDetail,
  type OpsOrderDetail,
  type OpsPayment,
  type OpsRefund,
  type OpsTicket,
  type TimelineEntry,
} from "@/modules/operations/server";
import { format, fromDto, type MoneyDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, Card } from "@/ui";
import { cancelAcceptedOrderAction, readChatAction } from "./actions";
import { CancelAcceptedOrderForm } from "./cancel-accepted";
import { DeliveryChat } from "./chat";

export const metadata: Metadata = { title: "Details" };

const time = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });
const m = (v: MoneyDto) => format(fromDto(v));

/** Everything about one shop order or delivery in one place (read-only). */
export default async function OpsLookupDetailPage({ params }: PageProps<"/ops/lookup/[reference]">) {
  const actor = await getActor();
  if (!actor) return null;
  const reference = decodeURIComponent((await params).reference).toUpperCase();
  const isOrder = reference.startsWith("QR-");
  const found = await (isOrder ? getOrderForOps(actor, reference).then((o) => ({ o })) : getDeliveryForOps(actor, reference).then((d) => ({ d }))).catch(() => null);
  if (!found) {
    return (
      <>
        <Back />
        <Alert tone="info">Nothing found for {reference}, or it&apos;s in a city your role doesn&apos;t cover.</Alert>
      </>
    );
  }
  return "o" in found ? <OrderView o={found.o} /> : <DeliveryView d={found.d} />;
}

function Back() {
  return (
    <Link href="/ops/lookup" className="text-sm font-semibold text-primary">
      ← Search
    </Link>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 py-1 text-sm">
      <span className="text-fg-muted">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

function OrderView({ o }: { o: OpsOrderDetail }) {
  return (
    <>
      <Back />
      <div className="flex flex-col gap-1">
        <h1 className="font-mono text-2xl font-bold">Order {o.reference}</h1>
        <p className="text-sm text-fg-muted">
          {o.status.replaceAll("_", " ")} · {o.shop}, {o.branch} ({o.city}) · {o.method === "pickup" ? "Collection" : "Delivery"} · placed {time.format(o.placedAt)}
        </p>
      </div>
      {o.cancelReason && <Alert tone="info">Cancelled: {o.cancelReason}</Alert>}
      <StaffCancel o={o} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-2 font-semibold">Customer</h2>
          <Row label="Name">{o.customer.name ?? "Unknown"}</Row>
          {o.contactsShown ? (
            <>
              <Row label="Phone">{o.customer.phone ? formatPhoneNational(o.customer.phone) : "Not given"}</Row>
              <Row label="Email">{o.customer.email ?? "Not given"}</Row>
            </>
          ) : (
            <p className="text-xs text-fg-muted">Contact details need the &quot;see contact numbers&quot; permission.</p>
          )}
          {o.recipient && (
            <Row label="Recipient">
              {o.recipient.name ?? ""} {o.recipient.phone ? formatPhoneNational(o.recipient.phone) : ""}
            </Row>
          )}
          {o.customerNote && <Row label="Note">{o.customerNote}</Row>}
          {o.delivery && (
            <Row label="Delivery">
              <Link className="font-mono text-primary" href={`/ops/lookup/${o.delivery.reference}`}>
                {o.delivery.reference}
              </Link>{" "}
              ({o.delivery.status.replaceAll("_", " ")})
            </Row>
          )}
          {o.acceptedAt && <Row label="Shop accepted">{time.format(o.acceptedAt)}</Row>}
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">Items and total</h2>
          {o.items.map((i, n) => (
            <Row key={n} label={`${i.quantity} × ${i.name}`}>
              {m(i.total)}
            </Row>
          ))}
          <div className="mt-2 border-t border-border pt-2">
            <Row label="Items">{m(o.subtotal)}</Row>
            <Row label="Delivery fee">{m(o.deliveryFee)}</Row>
            <Row label="Service fee">{m(o.serviceFee)}</Row>
            {fromDto(o.discount).amountMinor > 0n && <Row label="Discount">-{m(o.discount)}</Row>}
            <Row label="Total">
              <strong>{m(o.total)}</strong>
            </Row>
          </div>
        </Card>
      </div>
      <Money payments={o.payments} refunds={o.refunds} />
      <Tickets tickets={o.tickets} />
      <Timeline items={o.timeline} />
    </>
  );
}

const BEFORE_PICKUP = ["pending", "searching_for_driver", "assigned", "at_pickup"];

/** Accepted but not yet handed over: staff can cancel and refund in full (needs refund permission and a fresh authenticator code). */
function StaffCancel({ o }: { o: OpsOrderDetail }) {
  const paid = o.payments.some((p) => p.status === "successful");
  if (!paid) return null;
  if (o.status === "confirmed" || o.status === "preparing" || (o.status === "ready" && o.method === "pickup")) {
    return (
      <Card>
        <h2 className="mb-1 font-semibold">Cancel and refund</h2>
        <p className="mb-3 text-sm text-fg-muted">
          The shop has accepted this order but not handed it over. Cancelling refunds the customer in full and tells the shop to stop. Needs refund permission and a fresh authenticator code.
        </p>
        <CancelAcceptedOrderForm action={cancelAcceptedOrderAction.bind(null, o.reference)} />
      </Card>
    );
  }
  if (o.status === "ready" && o.delivery && BEFORE_PICKUP.includes(o.delivery.status)) {
    return (
      <Alert tone="info">
        A rider hasn&apos;t collected this order yet. To cancel and refund it in full, cancel its delivery{" "}
        <Link className="font-mono font-semibold text-primary" href={`/ops/lookup/${o.delivery.reference}`}>
          {o.delivery.reference}
        </Link>{" "}
        from the Deliveries page.
      </Alert>
    );
  }
  return null;
}

function DeliveryView({ d }: { d: OpsDeliveryDetail }) {
  return (
    <>
      <Back />
      <div className="flex flex-col gap-1">
        <h1 className="font-mono text-2xl font-bold">Delivery {d.reference}</h1>
        <p className="text-sm text-fg-muted">
          {d.status.replaceAll("_", " ")} · {d.from} · {d.city} · created {time.format(d.createdAt)}
          {d.deliveredAt ? ` · delivered ${time.format(d.deliveredAt)}` : ""}
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-2 font-semibold">People</h2>
          {d.orderReference && (
            <Row label="Shop order">
              <Link className="font-mono text-primary" href={`/ops/lookup/${d.orderReference}`}>
                {d.orderReference}
              </Link>
            </Row>
          )}
          {d.requestReference && <Row label="Request">{d.requestReference}</Row>}
          <Row label={d.personal ? "Sender" : "Customer"}>
            {d.customer ? `${d.customer.name ?? ""} ${d.customer.phone ? formatPhoneNational(d.customer.phone) : ""}` : "None"}
          </Row>
          <Row label="Rider">{d.rider ? `${d.rider.name} ${d.rider.phone ? formatPhoneNational(d.rider.phone) : ""}` : "Not assigned"}</Row>
          <Row label="Size">{d.size}</Row>
          <Row label="Fee">
            {m(d.fee)} (paid by {d.payer === "vendor" ? "the business" : d.payer === "customer" ? "the customer" : "the order"})
          </Row>
          {d.proof && (
            <Row label="Proof">
              {d.proof.method}
              {d.proof.recipientName ? `, received by ${d.proof.recipientName}` : ""}
              {d.proof.hasPhoto ? ", photo taken" : ""} · {time.format(d.proof.capturedAt)}
            </Row>
          )}
          {!d.contactsShown && <p className="text-xs text-fg-muted">Phone numbers need the &quot;see contact numbers&quot; permission.</p>}
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">Pickup and drop-off</h2>
          {d.stops.map((s, n) => (
            <div key={n} className="border-b border-border py-2 text-sm last:border-0">
              <p className="font-semibold">{s.kind === "pickup" ? "Pickup" : "Drop-off"}</p>
              <p>{s.address}</p>
              <p className="text-fg-muted">
                {s.contact}
                {s.phone ? ` · ${formatPhoneNational(s.phone)}` : ""}
              </p>
              {s.instructions && <p className="text-fg-muted">Note: {s.instructions}</p>}
              <p className="text-xs text-fg-muted">
                {s.arrivedAt ? `Rider arrived ${time.format(s.arrivedAt)}` : "Rider not there yet"}
                {s.completedAt ? ` · done ${time.format(s.completedAt)}` : ""}
              </p>
            </div>
          ))}
        </Card>
      </div>
      {d.offers.length > 0 && (
        <Card>
          <h2 className="mb-2 font-semibold">Riders offered ({d.offers.length})</h2>
          {d.offers.map((a, n) => (
            <Row key={n} label={`${a.rider} · ${time.format(a.offeredAt)}`}>
              {a.status}
              {a.reason ? ` (${a.reason})` : ""}
            </Row>
          ))}
        </Card>
      )}
      <Card>
        <h2 className="mb-2 font-semibold">
          Chat and calls ({d.chatMessages} messages, {d.calls} calls)
        </h2>
        {d.canReadChat ? (
          <DeliveryChat action={readChatAction.bind(null, d.reference)} count={d.chatMessages} />
        ) : (
          <p className="text-sm text-fg-muted">Reading chats needs support access.</p>
        )}
      </Card>
      <Money payments={d.payments} refunds={d.refunds} />
      <Tickets tickets={d.tickets} />
      <Timeline items={d.timeline} />
    </>
  );
}

function Money({ payments, refunds }: { payments: OpsPayment[]; refunds: OpsRefund[] }) {
  return (
    <Card>
      <h2 className="mb-2 font-semibold">Payment and refunds</h2>
      {payments.length === 0 && <p className="text-sm text-fg-muted">No online payment.</p>}
      {payments.map((p) => (
        <Row key={p.reference} label={`Payment ${p.reference}`}>
          {m(p.amount)} · {p.status.replaceAll("_", " ")}
          {p.paidAt ? ` · paid ${time.format(p.paidAt)}` : ""}
          {fromDto(p.refunded).amountMinor > 0n ? ` · refunded ${m(p.refunded)}` : ""}
        </Row>
      ))}
      {refunds.map((r, n) => (
        <div key={n} className="border-t border-border py-2 text-sm">
          <p className="font-semibold">
            Refund {m(r.amount)} · {r.status === "succeeded" ? "completed" : r.status}
          </p>
          <p className="text-fg-muted">{r.reason}</p>
          <p className="text-xs text-fg-muted">
            asked {time.format(r.requestedAt)}
            {r.completedAt ? ` · ${r.status === "failed" ? "failed" : "completed"} ${time.format(r.completedAt)}` : ""} · attempts {r.attempts}
            {r.providerStatus ? ` · Paystack: ${r.providerStatus}` : ""}
            {r.providerRefundId ? ` · Paystack refund ${r.providerRefundId}` : ""}
          </p>
        </div>
      ))}
      {refunds.some((r) => r.status === "failed" || r.status === "requested" || r.status === "processing") && (
        <p className="mt-2 text-sm">
          Act on refunds in{" "}
          <Link href="/ops/money" className="font-semibold text-primary">
            Money
          </Link>
          .
        </p>
      )}
    </Card>
  );
}

function Tickets({ tickets }: { tickets: OpsTicket[] }) {
  if (tickets.length === 0) return null;
  return (
    <Card>
      <h2 className="mb-2 font-semibold">Support conversations</h2>
      {tickets.map((t) => (
        <Row
          key={t.reference}
          label={`${t.subject} · ${time.format(t.createdAt)}`}
        >
          <Link href={`/ops/support/${t.reference}`} className="font-mono text-primary">
            {t.reference}
          </Link>{" "}
          ({t.status.replaceAll("_", " ")})
        </Row>
      ))}
    </Card>
  );
}

function Timeline({ items }: { items: TimelineEntry[] }) {
  return (
    <Card>
      <h2 className="mb-2 font-semibold">History</h2>
      <ol className="flex flex-col gap-1 border-l-2 border-border pl-3 text-sm">
        {items.map((t, n) => (
          <li key={n}>
            <span className="text-xs text-fg-muted">{time.format(t.at)}</span> · <span className="font-medium">{t.what}</span>
            {t.by ? <span className="text-fg-muted"> · {t.by}</span> : null}
            {t.reason ? <span className="text-fg-muted">: {t.reason}</span> : null}
          </li>
        ))}
      </ol>
    </Card>
  );
}
