import type { Metadata } from "next";
import Link from "next/link";
import { listMyOrders } from "@/modules/orders/server";
import { format, fromDto } from "@/platform/money";
import { buttonClasses, Card } from "@/ui";
import { AutoRefresh } from "../_components/action-button";
import { customerOrGate } from "../_components/customer-gate";
import { OrderStageBadge } from "../_components/order-stage";

export const metadata: Metadata = { title: "My orders" };

const when = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const LIVE = ["awaiting_shop", "preparing", "finding_rider", "rider_assigned", "rider_to_shop", "rider_arrived", "picked_up", "ready_for_pickup", "on_the_way", "rider_waiting", "returning"];

export default async function MyOrdersPage() {
  const { actor, gate } = await customerOrGate("/orders");
  if (!actor) return gate;
  const orders = await listMyOrders(actor);

  return (
    <>
      {orders.some((o) => LIVE.includes(o.stage)) && <AutoRefresh seconds={10} />}
      <h1 className="text-2xl font-bold">My orders</h1>
      {orders.length === 0 && (
        <Card className="flex flex-col gap-3">
          <p className="text-fg-muted">You haven&apos;t ordered anything yet.</p>
          <Link href="/shop" className={buttonClasses("primary")}>
            Find a shop
          </Link>
        </Card>
      )}
      <ul className="flex flex-col gap-3">
        {orders.map((o) => (
          <li key={o.reference}>
            <Link href={`/orders/${o.reference}`} className="block">
              <Card className="flex items-start justify-between gap-3 transition hover:border-primary">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-semibold">{o.shopName} {o.isGift && <span className="ml-1 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-bold text-primary">🎁 GIFT</span>}</p>
                  <p className="truncate text-sm text-fg-muted">
                    {o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}
                  </p>
                  <p className="text-xs text-fg-muted">
                    {when.format(o.placedAt)} · {o.reference}
                  </p>
                  <p className="text-xs font-medium text-fg-muted">
                    {o.fulfillmentMethod === "pickup" ? "Store pickup" : "Home delivery"} · {o.stage === "cancelled" ? "Cancelled" : o.fulfillmentMethod === "pickup" ? o.stage === "delivered" ? "Picked up by customer" : o.stage === "ready_for_pickup" ? "Ready for collection" : "Awaiting collection"  : o.stage === "delivered" ? "Delivered to recipient" : o.stage === "returned" ? "Returned to shop" : ["picked_up", "on_the_way", "rider_waiting", "returning"].includes(o.stage) ? "Collected by rider" : "Delivery in progress"}
                  </p>
                  {o.branchName && <p className="text-xs text-fg-muted">Branch: {o.branchName}</p>}
                  {o.deliveryReference && <p className="text-xs text-fg-muted">Delivery reference: {o.deliveryReference}</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <OrderStageBadge stage={o.stage} fulfillmentMethod={o.fulfillmentMethod} />
                  <span className="font-bold tabular-nums">{format(fromDto(o.total))}</span>
                </div>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
