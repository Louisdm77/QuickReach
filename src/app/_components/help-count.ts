import "server-only";
import { countMyUnreadTickets } from "@/modules/support/server";

/** Support replies this person hasn't read yet (0 if it can't be worked out). */
export function helpCount(userId: string | null | undefined): Promise<number> {
  if (!userId) return Promise.resolve(0);
  return countMyUnreadTickets(userId).catch(() => 0);
}
