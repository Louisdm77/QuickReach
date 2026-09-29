/** What a support conversation is about (the database's ticket categories, in plain words). */
export const SUPPORT_TOPICS = {
  order_issue: "A shop order",
  delivery_issue: "A delivery or package",
  payment_issue: "Payments, refunds or withdrawals",
  account: "My account",
  driver_issue: "A rider",
  other: "Something else",
} as const;
export type SupportTopic = keyof typeof SUPPORT_TOPICS;
