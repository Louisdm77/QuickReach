import "server-only";
import { expireRiderRequests, expireUnpaidDeliveries } from "@/modules/logistics/server";
import { expireUnpaidOrders } from "@/modules/orders/server";
import { logger } from "@/platform/logging";
import { claimInterval } from "@/platform/settings";

/**
 * Tidy-up jobs. They run in the background after busy pages load (at most once
 * every few minutes across all servers), so no separate scheduler is needed:
 * whenever people use QuickReach, old unpaid orders and deliveries get cleared.
 */
const EVERY_SECONDS = 5 * 60;
const log = logger.child({ module: "housekeeping" });

export async function runHousekeeping(requestId: string, force = false): Promise<{ ran: boolean; deliveries: number; orders: number }> {
  // Riders chosen by a sender who didn't answer: every minute, so the job isn't held up.
  if (force || (await claimInterval("housekeeping.rider_requests", 60))) {
    await expireRiderRequests(requestId).catch((error: unknown) => log.error({ err: error }, "expiring rider requests failed"));
  }
  if (!force && !(await claimInterval("housekeeping.last_run", EVERY_SECONDS))) return { ran: false, deliveries: 0, orders: 0 };
  const [deliveries, orders] = await Promise.all([
    expireUnpaidDeliveries(requestId).catch((error: unknown) => {
      log.error({ err: error }, "expiring unpaid deliveries failed");
      return 0;
    }),
    expireUnpaidOrders(requestId).catch((error: unknown) => {
      log.error({ err: error }, "expiring unpaid orders failed");
      return 0;
    }),
  ]);
  if (deliveries || orders) log.info({ deliveries, orders }, "cancelled unpaid items");
  return { ran: true, deliveries, orders };
}
