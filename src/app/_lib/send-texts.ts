import "server-only";
import { after } from "next/server";
import { alertStuckDeliveries, expireUnpaidDeliveries } from "@/modules/logistics/server";
import { sendQueuedPush, sendQueuedSms } from "@/modules/notifications/server";
import { expireUnpaidOrders } from "@/modules/orders/server";
import { requestId } from "@/platform/ids";
import { logger } from "@/platform/logging";
import { claimInterval } from "@/platform/settings";

/** How often the unpaid clean-up may run, across all servers. */
const TIDY_EVERY_SECONDS = 5 * 60;

/**
 * Sends any queued text messages and phone notifications once the current
 * response has gone out, so nobody waits for the providers. Called after
 * actions that queue messages, and on busy pages (which also retries any that
 * failed earlier). At most every 5 minutes it also cancels orders and
 * deliveries never paid for within an hour (after checking with Paystack),
 * and alerts staff about jobs waiting too long for a rider.
 */
export function sendTextsSoon(): void {
  after(async () => {
    const [texts, pushes] = await Promise.allSettled([sendQueuedSms(), sendQueuedPush()]);
    if (texts.status === "rejected") logger.warn({ err: texts.reason, module: "notifications" }, "sending queued texts failed");
    if (pushes.status === "rejected") logger.warn({ err: pushes.reason, module: "notifications" }, "sending phone notifications failed");
    await tidyUnpaid();
  });
}

async function tidyUnpaid(): Promise<void> {
  try {
    if (!(await claimInterval("tidy.unpaid", TIDY_EVERY_SECONDS))) return;
    const id = requestId();
    const orders = await expireUnpaidOrders(id);
    const deliveries = await expireUnpaidDeliveries(id);
    const stuck = await alertStuckDeliveries(id).catch((error: unknown) => {
      logger.warn({ err: error, module: "logistics" }, "checking for stuck deliveries failed");
      return 0;
    });
    // The cancellations and alerts queue phone notifications: send them now.
    if (orders + deliveries + stuck > 0) await sendQueuedPush().catch(() => undefined);
  } catch (error) {
    logger.warn({ err: error, module: "unpaid" }, "cancelling unpaid items failed; will try again later");
  }
}
