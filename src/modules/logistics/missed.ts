/** Why a rider couldn't hand a package over, in the rider's words. */
export const MISSED_REASONS = {
  recipient_unreachable: "The receiver isn't answering calls",
  recipient_unavailable: "The receiver isn't there",
  wrong_address: "The address is wrong or can't be found",
  refused: "The receiver refused the package",
  unsafe_location: "The place isn't safe",
  other: "Another reason",
} as const;
export type MissedReason = keyof typeof MISSED_REASONS;

/** How long the rider waits for the receiver before taking the package back. */
export const RETURN_WAIT_MIN = 10;

export function returnAllowedFrom(reason: string, at: Date): Date {
  // Refused or unsafe: no point waiting.
  const wait = reason === "refused" || reason === "unsafe_location" ? 0 : RETURN_WAIT_MIN;
  return new Date(at.getTime() + wait * 60_000);
}
