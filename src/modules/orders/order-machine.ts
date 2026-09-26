import { defineMachine } from "@/platform/state-machine";

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "preparing",
  "ready",
  "fulfilled",
  "cancelled",
  "partially_refunded",
  "refunded",
  "disputed",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type OrderEvent =
  | "confirm"
  | "start_preparing"
  | "mark_ready"
  | "fulfil"
  | "cancel"
  | "refund_partial"
  | "refund_full"
  | "open_dispute"
  | "close_dispute";

/**
 * Order lifecycle (commerce). Fulfillment and delivery have their own machines;
 * the order reacts to their events rather than sharing a status column.
 */
export const orderMachine = defineMachine<OrderStatus, OrderEvent>({
  entity: "order",
  initial: "pending",
  terminal: ["cancelled", "refunded"],
  transitions: {
    // Payment verified server-side (or pay-later accepted) and the vendor accepts.
    confirm: { from: ["pending"], to: "confirmed" },
    start_preparing: { from: ["confirmed"], to: "preparing" },
    // Items that need no preparation can go straight from confirmed to ready.
    mark_ready: { from: ["confirmed", "preparing"], to: "ready" },
    // Delivered to the customer, or collected by the customer.
    fulfil: { from: ["ready"], to: "fulfilled" },
    // Cancellation after confirmation triggers the refund flow in payments.
    cancel: { from: ["pending", "confirmed", "preparing", "ready"], to: "cancelled" },
    // A second partial refund is a real change, not a replay, so it is not replayable.
    refund_partial: { from: ["fulfilled", "partially_refunded", "disputed"], to: "partially_refunded", replayable: false },
    refund_full: { from: ["fulfilled", "partially_refunded", "disputed"], to: "refunded" },
    open_dispute: { from: ["fulfilled", "partially_refunded"], to: "disputed" },
    close_dispute: { from: ["disputed"], to: "fulfilled" },
  },
});
