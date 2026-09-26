import { defineMachine } from "@/platform/state-machine";

export const FULFILLMENT_STATUSES = [
  "pending",
  "accepted",
  "picking",
  "packing",
  "ready_for_pickup",
  "handed_off",
  "cancelled",
] as const;

export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number];

export type FulfillmentEvent = "accept" | "start_picking" | "start_packing" | "mark_ready" | "hand_off" | "cancel";

/**
 * Work done at the vendor branch before a rider (or the customer) takes the goods.
 * Separate from delivery by design (constitution section 12).
 * `hand_off` additionally requires an active delivery assignment and a matching
 * pickup code; those guards live in the fulfillment service, not here.
 */
export const fulfillmentMachine = defineMachine<FulfillmentStatus, FulfillmentEvent>({
  entity: "fulfillment",
  initial: "pending",
  terminal: ["handed_off", "cancelled"],
  transitions: {
    accept: { from: ["pending"], to: "accepted" },
    start_picking: { from: ["accepted"], to: "picking" },
    start_packing: { from: ["accepted", "picking"], to: "packing" },
    mark_ready: { from: ["accepted", "picking", "packing"], to: "ready_for_pickup" },
    hand_off: { from: ["ready_for_pickup"], to: "handed_off" },
    cancel: { from: ["pending", "accepted", "picking", "packing", "ready_for_pickup"], to: "cancelled" },
  },
});
