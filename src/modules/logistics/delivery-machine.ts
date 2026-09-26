import { defineMachine } from "@/platform/state-machine";

export const DELIVERY_STATUSES = [
  "pending",
  "searching_for_driver",
  "assigned",
  "at_pickup",
  "picked_up",
  "in_transit",
  "delivered",
  "failed",
  "returning",
  "returned",
  "cancelled",
  "disputed",
  "dispute_resolved",
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export type DeliveryEvent =
  | "request_driver"
  | "assign"
  | "unassign"
  | "arrive_at_pickup"
  | "pick_up"
  | "start_transit"
  | "deliver"
  | "fail_attempt"
  | "retry"
  | "start_return"
  | "complete_return"
  | "cancel"
  | "open_dispute"
  | "close_dispute";

/**
 * Delivery lifecycle (logistics). A delivery exists with or without an order:
 * marketplace orders create one through fulfillment, WhatsApp/API/manual
 * requests create one directly.
 *
 * "Driver arriving" and "arriving at drop-off" are geofence events recorded in
 * the status history, not separate statuses, so a GPS glitch can never block
 * a real transition.
 */
export const deliveryMachine = defineMachine<DeliveryStatus, DeliveryEvent>({
  entity: "delivery",
  initial: "pending",
  terminal: ["cancelled", "dispute_resolved"],
  transitions: {
    // Scheduled time reached (and payment settled when the sender pays up front).
    request_driver: { from: ["pending"], to: "searching_for_driver" },
    // Not replayable: a second assign for a different rider must fail, never "succeed".
    assign: { from: ["searching_for_driver"], to: "assigned", replayable: false },
    // Rider declined, timed out, broke down before pickup, or ops reassigned.
    unassign: { from: ["assigned", "at_pickup"], to: "searching_for_driver", replayable: false },
    arrive_at_pickup: { from: ["assigned"], to: "at_pickup" },
    // Requires the pickup code from the vendor (enforced in the service).
    pick_up: { from: ["assigned", "at_pickup"], to: "picked_up" },
    start_transit: { from: ["picked_up"], to: "in_transit" },
    // Requires proof of delivery: OTP, signature or photo (enforced in the service and DB).
    deliver: { from: ["picked_up", "in_transit"], to: "delivered" },
    // Requires reason, photo and a logged call attempt (enforced in the service).
    fail_attempt: { from: ["picked_up", "in_transit"], to: "failed" },
    retry: { from: ["failed"], to: "in_transit" },
    start_return: { from: ["failed"], to: "returning" },
    complete_return: { from: ["returning"], to: "returned" },
    // After pickup the goods are with the rider, so cancellation becomes a return instead.
    cancel: { from: ["pending", "searching_for_driver", "assigned", "at_pickup"], to: "cancelled" },
    open_dispute: { from: ["delivered", "returned"], to: "disputed" },
    close_dispute: { from: ["disputed"], to: "dispute_resolved" },
  },
});

/** Statuses in which a rider is responsible for the delivery. */
export const ACTIVE_DRIVER_STATUSES: readonly DeliveryStatus[] = [
  "assigned",
  "at_pickup",
  "picked_up",
  "in_transit",
  "failed",
  "returning",
];

/** Statuses in which the recipient's precise location may be shown to the assigned rider. */
export const LOCATION_VISIBLE_TO_DRIVER: readonly DeliveryStatus[] = ["assigned", "at_pickup", "picked_up", "in_transit", "failed"];
