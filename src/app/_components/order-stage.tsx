import type { OrderStage } from "@/modules/orders";

/** Where a customer's order is, in plain words, for the customer and for the business. */
const CUSTOMER: Record<OrderStage, string> = {
  awaiting_payment: "Waiting for payment",
  awaiting_shop: "Paid · waiting for the shop to accept",
  preparing: "The shop is preparing your order",
  finding_rider: "Order ready · finding a rider",
  rider_assigned: "Rider assigned",
  rider_to_shop: "Rider heading to the shop",
  rider_arrived: "Rider arrived at the shop",
  picked_up: "Order collected from the shop",
  ready_for_pickup: "Ready for you to collect",
  on_the_way: "On the way to you",
  rider_waiting: "Your rider is at your address",
  returning: "Going back to the shop",
  returned: "Returned to the shop",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const BUSINESS: Record<OrderStage, string> = {
  awaiting_payment: "Not paid yet",
  awaiting_shop: "New paid order",
  preparing: "Getting ready",
  finding_rider: "Ready · finding a rider",
  rider_assigned: "Rider assigned",
  rider_to_shop: "Rider coming to you",
  rider_arrived: "Rider at the shop",
  picked_up: "Picked up by rider",
  ready_for_pickup: "Ready for collection",
  on_the_way: "With the rider",
  rider_waiting: "Rider can't reach the customer",
  returning: "Coming back to you",
  returned: "Returned to the shop",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const TONE: Record<OrderStage, string> = {
  awaiting_payment: "bg-warning/15 text-warning",
  awaiting_shop: "bg-accent/25 text-fg",
  preparing: "bg-primary/10 text-primary",
  finding_rider: "bg-primary/10 text-primary",
  rider_assigned: "bg-primary/10 text-primary",
  rider_to_shop: "bg-primary/10 text-primary",
  rider_arrived: "bg-primary/10 text-primary",
  picked_up: "bg-primary/10 text-primary",
  ready_for_pickup: "bg-primary/10 text-primary",
  on_the_way: "bg-primary/10 text-primary",
  rider_waiting: "bg-warning/15 text-warning",
  returning: "bg-warning/15 text-warning",
  returned: "bg-warning/15 text-warning",
  delivered: "bg-success/15 text-success",
  cancelled: "bg-danger/15 text-danger",
};

export const orderStageLabel = (stage: OrderStage, who: "customer" | "business" = "customer", fulfillmentMethod?: "delivery" | "pickup") => {
  if (stage === "delivered" && fulfillmentMethod === "pickup") return who === "customer" ? "Picked up by you" : "Collected by customer";
  return (who === "customer" ? CUSTOMER : BUSINESS)[stage];
};

export function OrderStageBadge({ stage, who = "customer", fulfillmentMethod }: { stage: OrderStage; who?: "customer" | "business"; fulfillmentMethod?: "delivery" | "pickup" }) {
  return <span className={`inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[stage]}`}>{orderStageLabel(stage, who, fulfillmentMethod)}</span>;
}

/** Customer progress reflects confirmed payment and actual order/delivery transitions. */
type ProgressStep = { stages: OrderStage[]; label: string };
const DELIVERY_STEPS: ProgressStep[] = [
  { stages: ["awaiting_payment"], label: "Awaiting payment" },
  { stages: ["awaiting_shop"], label: "Payment confirmed" },
  { stages: ["awaiting_shop"], label: "Waiting for shop acceptance" },
  { stages: ["preparing"], label: "Order accepted · being prepared" },
  { stages: ["finding_rider"], label: "Order ready · finding a rider" },
  { stages: ["rider_assigned"], label: "Rider assigned" },
  { stages: ["rider_to_shop"], label: "Rider heading to the shop" },
  { stages: ["rider_arrived"], label: "Rider arrived at the shop" },
  { stages: ["picked_up"], label: "Order collected" },
  { stages: ["on_the_way"], label: "On the way to you" },
  { stages: ["delivered"], label: "Delivered" },
];
const PICKUP_STEPS: ProgressStep[] = [
  { stages: ["awaiting_payment"], label: "Awaiting payment" },
  { stages: ["awaiting_shop"], label: "Payment confirmed" },
  { stages: ["awaiting_shop"], label: "Waiting for shop acceptance" },
  { stages: ["preparing"], label: "Order accepted · being prepared" },
  { stages: ["ready_for_pickup"], label: "Ready for collection" },
  { stages: ["delivered"], label: "Collected" },
];
const DELIVERY_ORDER: OrderStage[] = ["awaiting_payment", "awaiting_shop", "preparing", "finding_rider", "rider_assigned", "rider_to_shop", "rider_arrived", "picked_up", "on_the_way", "delivered"];
const PICKUP_ORDER: OrderStage[] = ["awaiting_payment", "awaiting_shop", "preparing", "ready_for_pickup", "delivered"];

export function OrderProgress({ stage, fulfillmentMethod = "delivery" }: { stage: OrderStage; fulfillmentMethod?: "delivery" | "pickup" }) {
  if (stage === "cancelled" || stage === "returning" || stage === "returned") return null;
  const pickup = fulfillmentMethod === "pickup";
  const steps = pickup ? PICKUP_STEPS : DELIVERY_STEPS;
  const order = pickup ? PICKUP_ORDER : DELIVERY_ORDER;
  const effectiveStage = stage === "rider_waiting" ? "on_the_way" : stage;
  const at = order.indexOf(effectiveStage);
  return (
    <ol className="flex flex-col gap-2" aria-label="Order progress">
      {steps.map((step, index) => {
        const target = order.indexOf(step.stages[0]!);
        const current = effectiveStage === "awaiting_shop" ? index === 2 : step.stages.includes(effectiveStage);
        const done = at > target || (stage === "awaiting_shop" && index === 1) || (stage === "delivered" && index < steps.length - 1);
        return (
          <li key={step.label} className="flex items-center gap-3" aria-current={current ? "step" : undefined}>
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? "bg-success text-bg" : current ? "border-2 border-primary text-primary" : "border-2 border-border text-fg-muted"}`} aria-hidden>
              {done ? "✓" : ""}
            </span>
            <span className={done ? "font-medium" : current ? "font-semibold text-primary" : "text-fg-muted"}>{step.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
