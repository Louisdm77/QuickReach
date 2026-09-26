import { defineMachine } from "@/platform/state-machine";

export const PAYMENT_STATUSES = [
  "initiated",
  "pending",
  "successful",
  "failed",
  "cancelled",
  "partially_refunded",
  "refunded",
  "disputed",
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export type PaymentEvent =
  | "mark_pending"
  | "succeed"
  | "fail"
  | "cancel"
  | "refund_partial"
  | "refund_full"
  | "open_dispute"
  | "win_dispute"
  | "lose_dispute";

/**
 * Payment intent lifecycle. Only the server moves it, and only after verifying
 * the provider's webhook signature or calling the provider's verify API
 * (constitution sections 24 and 25). The browser redirect never changes status.
 */
export const paymentMachine = defineMachine<PaymentStatus, PaymentEvent>({
  entity: "payment",
  initial: "initiated",
  terminal: ["failed", "cancelled", "refunded"],
  transitions: {
    mark_pending: { from: ["initiated"], to: "pending" },
    succeed: { from: ["initiated", "pending"], to: "successful" },
    fail: { from: ["initiated", "pending"], to: "failed" },
    cancel: { from: ["initiated", "pending"], to: "cancelled" },
    refund_partial: { from: ["successful", "partially_refunded"], to: "partially_refunded", replayable: false },
    refund_full: { from: ["successful", "partially_refunded", "disputed"], to: "refunded" },
    open_dispute: { from: ["successful", "partially_refunded"], to: "disputed" },
    win_dispute: { from: ["disputed"], to: "successful" },
    // A lost chargeback returns the money to the payer, like a full refund.
    lose_dispute: { from: ["disputed"], to: "refunded" },
  },
});
