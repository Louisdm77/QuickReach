import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { listOrganizationDeliveries } from "@/modules/logistics/server";
import { listShopOrders } from "@/modules/orders/server";
import { getBusinessEarnings } from "@/modules/payments/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { Alert, Card } from "@/ui";

export const metadata: Metadata = { title: "Business overview" };

const ACTIVE_DELIVERIES = ["pending", "searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning"];
const MOVING_ORDERS = ["ready_for_pickup", "finding_rider", "rider_assigned", "rider_to_shop", "rider_arrived", "picked_up", "on_the_way", "rider_waiting", "returning"];

function lagosDate(value: Date): string {
  return value.toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });
}

/** A read-only operating snapshot. All counts and figures come from existing authorised services. */
export default async function BusinessOverviewPage({ params }: PageProps<"/business/[slug]">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });

  if (business.status !== "active" && business.status !== "pending_verification") {
    return (
      <>
        {business.status === "rejected" && <Alert tone="danger" title="Blocked">{business.reviewNote ?? "This business can't operate. Contact Deliverr."}</Alert>}
        {business.status === "suspended" && <Alert tone="danger" title="Suspended">Contact Deliverr.</Alert>}
        {business.status === "closed" && <Alert tone="info" title="Closed">This business is closed.</Alert>}
      </>
    );
  }

  const [orders, deliveries, earnings] = await Promise.all([
    business.sellsOnMarketplace ? listShopOrders(actor, business.id).catch(() => null) : Promise.resolve(null),
    business.usesLogistics ? listOrganizationDeliveries(actor, business.id, 30).catch(() => null) : Promise.resolve(null),
    getBusinessEarnings(actor, business.id).catch(() => null),
  ]);
  const today = lagosDate(new Date());
  const todayOrders = orders?.filter((order) => lagosDate(order.placedAt) === today) ?? [];
  const newOrders = orders?.filter((order) => order.stage === "awaiting_shop") ?? [];
  const preparingOrders = orders?.filter((order) => order.stage === "preparing") ?? [];
  const movingOrders = orders?.filter((order) => MOVING_ORDERS.includes(order.stage)) ?? [];
  const activeDeliveries = deliveries?.filter((delivery) => ACTIVE_DELIVERIES.includes(delivery.status)) ?? [];
  const base = `/business/${business.slug}`;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold text-primary">BUSINESS OVERVIEW</p>
        <h1 className="text-2xl font-bold">Good to see you</h1>
        <p className="text-sm text-fg-muted">A live snapshot of your business activity. Your branch permissions still determine which records and actions you can access.</p>
      </div>

      {business.status === "pending_verification" && (
        <Alert tone="info" title="Verification pending">You can use the available business tools while Deliverr reviews your business.</Alert>
      )}

      {(orders !== null || deliveries !== null || earnings !== null) && (
        <section className="grid grid-cols-2 gap-3" aria-label="Business activity today">
          {orders !== null && <Metric label="Orders today" value={todayOrders.length.toString()} detail="Marketplace orders placed today" />}
          {orders !== null && <Metric label="Needs attention" value={newOrders.length.toString()} detail="New orders awaiting your branch" emphasis={newOrders.length > 0} />}
          {orders !== null && <Metric label="Being prepared" value={preparingOrders.length.toString()} detail="Orders your team is preparing" />}
          {deliveries !== null && <Metric label="Active deliveries" value={activeDeliveries.length.toString()} detail="Recent deliveries still in progress" />}
          {earnings !== null && <Metric label="Sales this week" value={format(fromDto(earnings.salesThisWeek))} detail="Delivered marketplace orders, after commission" />}
        </section>
      )}

      <section className="flex flex-col gap-3" aria-label="Needs attention">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">Needs attention</h2>
          {orders !== null && <Link href={`${base}/orders`} className="text-sm font-semibold text-primary">All orders</Link>}
        </div>
        {orders === null && deliveries === null ? (
          <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-4 text-sm text-fg-muted">Your role does not include access to order or delivery summaries.</p>
        ) : (
          <div className="grid gap-3">
            {orders !== null && (
              <Link href={`${base}/orders`} className="block">
                <Card className="flex flex-row items-center justify-between gap-3">
                  <span><span className="block font-semibold">New shop orders</span><span className="text-sm text-fg-muted">Orders waiting for a branch decision</span></span>
                  <span className="rounded-full bg-primary-soft px-3 py-1 font-bold tabular-nums text-primary">{newOrders.length}</span>
                </Card>
              </Link>
            )}
            {deliveries !== null && (
              <Link href={`${base}/deliveries`} className="block">
                <Card className="flex flex-row items-center justify-between gap-3">
                  <span><span className="block font-semibold">Delivery requests</span><span className="text-sm text-fg-muted">Unpaid or active business deliveries</span></span>
                  <span className="rounded-full bg-primary-soft px-3 py-1 font-bold tabular-nums text-primary">{activeDeliveries.length}</span>
                </Card>
              </Link>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-label="Current orders">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">Current orders</h2>
          {orders !== null && <Link href={`${base}/orders`} className="text-sm font-semibold text-primary">Manage orders</Link>}
        </div>
        {orders === null ? (
          <p className="text-sm text-fg-muted">Order summaries are not available for this role.</p>
        ) : movingOrders.length + preparingOrders.length + newOrders.length === 0 ? (
          <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-4 text-sm text-fg-muted">No active marketplace orders right now.</p>
        ) : (
          <div className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg">
            {[...newOrders, ...preparingOrders, ...movingOrders].slice(0, 5).map((order) => (
              <div key={order.reference} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{order.reference}</p>
                  <p className="text-xs text-fg-muted">{order.branchName ? `${order.branchName} · ` : ""}{order.fulfillmentMethod === "pickup" ? "Store pickup" : "Delivery"}</p>
                </div>
                <span className="shrink-0 text-xs font-semibold capitalize text-primary">{order.stage.replaceAll("_", " ")}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="grid grid-cols-2 gap-3" aria-label="Business tools">
        <Shortcut href={`${base}/orders`} title="Orders" detail="Accept, prepare and complete" />
        <Shortcut href={`${base}/products`} title="Products" detail="Manage your shop and availability" />
        <Shortcut href={`${base}/money`} title="Money" detail="Balances, earnings and payouts" />
        <Shortcut href={`${base}/branches`} title="Branches" detail="Locations and branch details" />
      </section>
    </div>
  );
}

function Metric({ label, value, detail, emphasis = false }: { label: string; value: string; detail: string; emphasis?: boolean }) {
  return (
    <Card className={`flex min-h-28 flex-col justify-between gap-2 ${emphasis ? "border-primary/40 bg-primary-soft/30" : ""}`}>
      <p className="text-xs font-semibold text-fg-muted">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <p className="text-xs text-fg-muted">{detail}</p>
    </Card>
  );
}

function Shortcut({ href, title, detail }: { href: string; title: string; detail: string }) {
  return (
    <Link href={href} className="block">
      <Card className="h-full">
        <p className="font-semibold text-primary">{title}</p>
        <p className="mt-1 text-xs text-fg-muted">{detail}</p>
      </Card>
    </Link>
  );
}
