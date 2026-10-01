/**
 * When a rider can't hand a package over. Pure values, shared by the rider's
 * screen and the server. The reasons match the database's delivery_failures.
 */
export const MISSED_REASONS = {
  recipient_unreachable: "The receiver isn't answering calls",
  recipient_unavailable: "The receiver isn't at the address",
  wrong_address: "The address is wrong",
  refused: "The receiver refused the package",
  unsafe_location: "It isn't safe to deliver here",
  other: "Another reason",
} as const;
export type MissedReason = keyof typeof MISSED_REASONS;

/** How long the rider waits for the receiver before taking the package back. */
export const RETURN_WAIT_MINUTES = 10;

/** When the rider may start taking it back: straight away if refused or unsafe, otherwise after the wait. */
export function returnAllowedAt(reason: string, reportedAt: Date): Date {
  const wait = reason === "refused" || reason === "unsafe_location" ? 0 : RETURN_WAIT_MINUTES;
  return new Date(reportedAt.getTime() + wait * 60_000);
}
