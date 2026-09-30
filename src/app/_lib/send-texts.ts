import "server-only";
import { after } from "next/server";
import { sendQueuedPush, sendQueuedSms } from "@/modules/notifications/server";
import { runHousekeeping } from "@/modules/operations/server";
import { requestId } from "@/platform/ids";
import { logger } from "@/platform/logging";

/**
 * Sends any queued text messages and phone notifications once the current
 * response has gone out, so nobody waits for the providers. Called after
 * actions that queue messages, and on busy pages (which also retries any that
 * failed earlier). Also runs the tidy-up jobs (at most every few minutes),
 * such as cancelling orders and deliveries that were never paid for.
 */
export function sendTextsSoon(): void {
  after(async () => {
    // Tidy-up first, so anything it announces goes out in the same run.
    await runHousekeeping(requestId()).catch((error: unknown) => logger.warn({ err: error, module: "housekeeping" }, "housekeeping failed"));
    const [texts, pushes] = await Promise.allSettled([sendQueuedSms(), sendQueuedPush()]);
    if (texts.status === "rejected") logger.warn({ err: texts.reason, module: "notifications" }, "sending queued texts failed");
    if (pushes.status === "rejected") logger.warn({ err: pushes.reason, module: "notifications" }, "sending phone notifications failed");
  });
}
