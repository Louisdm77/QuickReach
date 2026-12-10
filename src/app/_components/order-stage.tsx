import type { OrderStage } from "@/modules/orders";

/** Where a customer's order is, in plain words, for the customer and for the business. */
const CUSTOMER: Record<OrderStage, string> = {
  awaiting_payment: "Waiting for payment",
  awaiting_shop: "Waiting for the shop to accept",
  preparing: "The shop is getting it ready",
  finding_rider: "Finding a rider",
  rider_to_shop: "Rider going to the shop",
  picked_up: "Rider picked up your order — on the way to you",
  ready_for_pickup: "Ready for you to collect",
  on_the_way: "On the way to you",
  rider_waiting: "Your rider is at your address",
  returning: "Going back to the shop",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const BUSINESS: Record<OrderStage, string> = {
  awaiting_payment: "Not paid yet",
  awaiting_shop: "New order",
  preparing: "Getting ready",
  finding_rider: "Finding a rider",
  rider_to_shop: "Rider coming to you",
  picked_up: "Picked up by rider",
  ready_for_pickup: "Ready for collection",
  on_the_way: "With the rider",
  rider_waiting: "Rider can't reach the customer",
  returning: "Coming back to you",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const TONE: Record<OrderStage, string> = {
  awaiting_payment: "bg-warning/15 text-warning",
  awaiting_shop: "bg-accent/25 text-fg",
  preparing: "bg-primary/10 text-primary",
  finding_rider: "bg-primary/10 text-primary",
  rider_to_shop: "bg-primary/10 text-primary",
  picked_up: "bg-primary/10 text-primary",
  ready_for_pickup: "bg-primary/10 text-primary",
  on_the_way: "bg-primary/10 text-primary",
  rider_waiting: "bg-warning/15 text-warning",
  returning: "bg-warning/15 text-warning",
  delivered: "bg-success/15 text-success",
  cancelled: "bg-danger/15 text-danger",
};

export const orderStageLabel = (stage: OrderStage, who: "customer" | "business" = "customer") => (who === "customer" ? CUSTOMER : BUSINESS)[stage];

export function OrderStageBadge({ stage, who = "customer" }: { stage: OrderStage; who?: "customer" | "business" }) {
  return <span className={`inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[stage]}`}>{orderStageLabel(stage, who)}</span>;
}

/** The customer's view of progress: the steps so far are ticked. */
const STEPS: { stages: OrderStage[]; label: string }[] = [
  { stages: ["awaiting_payment"], label: "Paid" },
  { stages: ["awaiting_shop"], label: "Shop accepted" },
  { stages: ["preparing"], label: "Getting ready" },
  { stages: ["ready_for_pickup"], label: "Ready for collection" },
  { stages: ["finding_rider", "rider_to_shop"], label: "Rider going to the shop" },
  { stages: ["picked_up"], label: "Rider picked up the order — on the way to you" },
  { stages: ["on_the_way"], label: "On the way to you" },
];
const ORDER: OrderStage[] = ["awaiting_payment", "awaiting_shop", "preparing", "ready_for_pickup", "finding_rider", "rider_to_shop", "picked_up", "on_the_way", "delivered"];

export function OrderProgress({ stage, fulfillmentMethod = "delivery" }: { stage: OrderStage; fulfillmentMethod?: "delivery" | "pickup" }) {
  // Going back to the shop isn't progress: the page explains it instead.
  if (stage === "cancelled" || stage === "returning") return null;
  const at = ORDER.indexOf(stage === "rider_waiting" ? "on_the_way" : stage);
  return (
    <ol className="flex flex-col gap-2" aria-label="Order progress">
      {STEPS.filter((s) => fulfillmentMethod === "pickup" ? !s.stages.some((step) => ["finding_rider", "rider_to_shop", "picked_up", "on_the_way"].includes(step)) : !s.stages.includes("ready_for_pickup")).map((s) => {
        const last = Math.max(...s.stages.map((x) => ORDER.indexOf(x)));
        const done = at > last;
        const current = s.stages.includes(stage);
        return (
          <li key={s.label} className="flex items-center gap-3" aria-current={current ? "step" : undefined}>
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                done ? "bg-success text-bg" : current ? "border-2 border-primary text-primary" : "border-2 border-border text-fg-muted"
              }`}
              aria-hidden
            >
              {done ? "✓" : ""}
            </span>
            <span className={done ? "font-medium" : current ? "font-semibold text-primary" : "text-fg-muted"}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
