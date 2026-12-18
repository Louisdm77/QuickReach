import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { type OrderView, PREP_TIMES } from "@/modules/orders";
import { listShopCancellationRequests, listShopOrders } from "@/modules/orders/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, Card } from "@/ui";
import { ActionButton, AutoRefresh } from "../../../_components/action-button";
import { OrderStageBadge } from "../../../_components/order-stage";
import { AcceptOrderForm, CancellationDecisionForm, RejectOrderForm } from "../../_components/order-forms";
import { acceptOrderAction, decideOrderCancellationRequestAction, orderReadyAction, pickupCollectedAction, rejectOrderAction } from "../../order-actions";

export const metadata: Metadata = { title: "Orders" };

const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const day = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/**
 * Orders customers placed in the shop. New ones need accepting; when packed,
 * "Ready for pickup" sends a rider. The page updates itself.
 */
export default async function BusinessOrdersPage({ params }: PageProps<"/business/[slug]/orders">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const [orders, cancellationRequests] = await Promise.all([listShopOrders(actor, business.id), listShopCancellationRequests(actor, business.id)]);
  const membership = actor.memberships.find((m) => m.organizationId === business.id);
  const canOperateBranchOrders = Boolean(membership && membership.branchIds !== null && membership.branchIds.length > 0);
  // With several branches, each order says which branch makes it (the one nearest the customer).
  const multiBranch = business.branches.length > 1;
  const fresh = orders.filter((o) => o.stage === "awaiting_shop");
  const preparing = orders.filter((o) => o.stage === "preparing");
  const moving = orders.filter((o) => ["ready_for_pickup", "finding_rider", "rider_assigned", "rider_to_shop", "rider_arrived", "picked_up", "on_the_way", "rider_waiting", "returning"].includes(o.stage));
  const done = orders.filter((o) => o.stage === "delivered" || o.stage === "returned" || o.stage === "cancelled");
  const accept = acceptOrderAction.bind(null, business.id, business.slug);
  const reject = rejectOrderAction.bind(null, business.id, business.slug);
  const ready = orderReadyAction.bind(null, business.id, business.slug);
  const collected = pickupCollectedAction.bind(null, business.id, business.slug);

  return (
    <>
      <AutoRefresh seconds={10} />
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Orders</h1>
        <p className="text-fg-muted">Orders customers placed in your shop. They have already paid. This page updates by itself.</p>
      </div>
      {!business.sellsOnMarketplace && (
        <Alert tone="info">
          Your shop is closed, so customers can&apos;t order.{" "}
          <Link className="font-semibold underline" href={`/business/${business.slug}/products`}>
            Open it on the Products tab
          </Link>
          .
        </Alert>
      )}

      <Section title="Cancellation requests" count={cancellationRequests.length} empty="No customers are asking to cancel.">
        {cancellationRequests.map((request) => (
          <Card key={request.id} className="flex flex-col gap-3">
            <div>
              <p className="font-semibold">{request.orderReference} · {request.customerName}</p>
              <p className="text-sm font-semibold text-primary">Branch: {request.branchName}</p>
              <p className="mt-1 text-sm">Customer&apos;s reason: {request.customerReason}</p>
              <p className="text-xs text-fg-muted">Received {day.format(request.createdAt)}</p>
            </div>
            {canOperateBranchOrders ? (
              <CancellationDecisionForm action={decideOrderCancellationRequestAction.bind(null, business.id, business.slug, request.id)} />
            ) : (
              <p className="text-sm text-fg-muted">The assigned branch manager must make this decision.</p>
            )}
          </Card>
        ))}
      </Section>

      <Section title="New orders" count={fresh.length} empty="No new orders.">
        {fresh.map((o) => (
          <OrderCard key={o.reference} order={o} showBranch={multiBranch} highlight>
            {o.acceptBy && (
              <p className="rounded-[var(--radius-md)] bg-warning/15 px-3 py-2 text-sm font-semibold">
                Accept or reject by {time.format(o.acceptBy)}. After that it&apos;s cancelled and the customer is refunded automatically.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {canOperateBranchOrders ? <>
                <AcceptOrderForm action={accept} reference={o.reference} prepTimes={PREP_TIMES} />
                <RejectOrderForm action={reject} reference={o.reference} />
              </> : <p className="text-sm text-fg-muted sm:col-span-2">Branch staff handle this order. You can monitor its progress here.</p>}
            </div>
          </OrderCard>
        ))}
      </Section>

      <Section title="Getting ready" count={preparing.length} empty="Nothing being prepared.">
        {preparing.map((o) => (
          <OrderCard key={o.reference} order={o} showBranch={multiBranch}>
            {o.acceptedAt && o.prepMinutes !== null && (
              <p className="text-sm text-fg-muted">You said it would be ready by {time.format(new Date(o.acceptedAt.getTime() + o.prepMinutes * 60_000))}.</p>
            )}
            {canOperateBranchOrders ? <>
              <ActionButton action={ready} hidden={{ reference: o.reference }} label={o.fulfillmentMethod === "pickup" ? "Ready for collection" : "Ready for pickup: send a rider"} pendingLabel={o.fulfillmentMethod === "pickup" ? "Updating order..." : "Sending a rider..."} />
              <RejectOrderForm action={reject} reference={o.reference} />
            </> : <p className="text-sm text-fg-muted">Branch staff handle this order. You can monitor its progress here.</p>}
          </OrderCard>
        ))}
      </Section>

      <Section title="With a rider" count={moving.length} empty="No orders with riders.">
        {moving.map((o) => (
          <OrderCard key={o.reference} order={o} showBranch={multiBranch}>
            {o.stage === "ready_for_pickup" && (canOperateBranchOrders ? <ActionButton action={collected} hidden={{ reference: o.reference }} label="Mark as collected" pendingLabel="Completing order..." /> : <p className="text-sm text-fg-muted">The assigned branch confirms collection.</p>)}
            {o.stage === "ready_for_pickup" && o.fulfillmentMethod === "pickup" && canOperateBranchOrders && <RejectOrderForm action={reject} reference={o.reference} />}
            {o.deliveryReference && (
              <Link className="text-sm font-semibold text-primary" href={`/business/${business.slug}/deliveries/${o.deliveryReference}`}>
                See the delivery and the rider →
              </Link>
            )}
            {["picked_up", "on_the_way", "rider_waiting", "returning"].includes(o.stage) && (
              <Link className="text-sm font-semibold text-primary underline" href={`/help?topic=order_issue&ref=${o.reference}#message`}>
                Report a fulfilment issue / request refund review
              </Link>
            )}
          </OrderCard>
        ))}
      </Section>

      {done.length > 0 && (
        <details className="rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          <summary className="cursor-pointer font-semibold">Finished (last 14 days): {done.length}</summary>
          <ul className="mt-3 flex flex-col divide-y divide-border text-sm">
            {done.map((o) => (
              <li key={o.reference} className="flex items-center justify-between gap-3 py-2">
                <span className="flex flex-col">
                  <span className="font-medium">
                    {o.reference} · {o.recipientName}
                  </span>
                  <span className="text-fg-muted">
                    {day.format(o.placedAt)} · {o.fulfillmentMethod === "pickup" ? "Store pickup" : "Delivery"}
                    {o.stage === "delivered" ? o.fulfillmentMethod === "pickup" ? " · Collected by customer" : " · Delivered to recipient" : o.stage === "returned" ? " · Returned to shop" : " · Cancelled"}
                    {o.cancelReason ? ` · ${o.cancelReason}` : ""}
                  </span>
                  {o.branchName && <span className="text-xs text-fg-muted">Branch: {o.branchName}</span>}
                  {o.deliveryReference && <span className="text-xs text-fg-muted">Delivery ref: {o.deliveryReference}</span>}
                  {["delivered", "returned"].includes(o.stage) && <Link className="text-xs font-semibold text-primary underline" href={`/help?topic=order_issue&ref=${o.reference}#message`}>Report issue / request refund review</Link>}
                </span>
                <span className="flex flex-col items-end gap-1">
                  <OrderStageBadge stage={o.stage} who="business" fulfillmentMethod={o.fulfillmentMethod} />
                  <span className="tabular-nums">{format(fromDto(o.shopReceives))}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function Section({ title, count, empty, children }: { title: string; count: number; empty: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h2 className="font-semibold">
        {title} {count > 0 && <span className="ml-1 rounded-full bg-primary px-2 py-0.5 text-xs text-bg">{count}</span>}
      </h2>
      {count === 0 ? <p className="text-sm text-fg-muted">{empty}</p> : children}
    </section>
  );
}

function OrderCard({ order: o, highlight = false, showBranch = false, children }: { order: OrderView; highlight?: boolean; showBranch?: boolean; children: React.ReactNode }) {
  return (
    <Card className={`flex flex-col gap-3 ${highlight ? "border-2 border-accent" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">
            {o.reference} <span className="font-normal text-fg-muted">· {time.format(o.placedAt)}</span>
          </p>
          <p className="text-sm text-fg-muted">
            For {o.recipientName}
            {o.recipientPhone ? ` · ${formatPhoneNational(o.recipientPhone)}` : ""} · {o.dropoff}
          </p>
          {showBranch && o.branchName && <p className="text-sm font-bold text-primary">Branch: {o.branchName}</p>}
          {o.isGift && <div className="rounded-[var(--radius-md)] border-2 border-primary bg-primary-soft/30 p-3"><p className="font-extrabold text-primary">🎁 GIFT ORDER</p><p className="text-xs text-fg-muted">Prepare and hand over as a gift.</p>{o.giftNote && <div className="mt-2 rounded border border-border bg-bg p-3"><p className="text-xs font-bold uppercase tracking-wide text-primary">Print and attach this message</p><p className="mt-1 whitespace-pre-wrap text-sm">{o.giftNote}</p></div>}</div>}
        </div>
        <OrderStageBadge stage={o.stage} who="business" fulfillmentMethod={o.fulfillmentMethod} />
      </div>
      <ul className="flex flex-col gap-1 rounded-[var(--radius-md)] bg-surface p-3 text-sm">
        {o.items.map((i) => (
          <li key={i.name} className="flex justify-between gap-3">
            <span>
              <span className="font-semibold">{i.quantity} ×</span> {i.name}
            </span>
            <span className="tabular-nums">{format(fromDto(i.total))}</span>
          </li>
        ))}
        {o.commission.amount_minor !== "0" && (
          <li className="mt-1 flex justify-between gap-3 border-t border-border pt-1 text-fg-muted">
            <span>Dehlivar commission</span>
            <span className="tabular-nums">- {format(fromDto(o.commission))}</span>
          </li>
        )}
        <li className={`flex justify-between gap-3 font-bold ${o.commission.amount_minor !== "0" ? "" : "mt-1 border-t border-border pt-1"}`}>
          <span>You get</span>
          <span className="tabular-nums">{format(fromDto(o.shopReceives))}</span>
        </li>
      </ul>
      {o.note && <p className="text-sm">Customer note: &quot;{o.note}&quot;</p>}
      {children}
    </Card>
  );
}
