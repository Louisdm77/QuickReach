import "server-only";
import { after } from "next/server";
import { expireRiderRequests } from "@/modules/logistics/server";
import { sendQueuedPush, sendQueuedSms } from "@/modules/notifications/server";
import { requestId } from "@/platform/ids";
import { logger } from "@/platform/logging";

/**
 * Sends any queued text messages and phone notifications once the current
 * response has gone out, so nobody waits for the providers. Called after
 * actions that queue messages, and on busy pages (which also retries any that
 * failed earlier). Also reopens jobs whose chosen rider didn't answer in time
 * (so whoever chose them is told).
 */
export function sendTextsSoon(): void {
  after(async () => {
    await expireRiderRequests(requestId()).catch((error: unknown) => logger.warn({ err: error, module: "logistics" }, "expiring rider requests failed"));
    const [texts, pushes] = await Promise.allSettled([sendQueuedSms(), sendQueuedPush()]);
    if (texts.status === "rejected") logger.warn({ err: texts.reason, module: "notifications" }, "sending queued texts failed");
    if (pushes.status === "rejected") logger.warn({ err: pushes.reason, module: "notifications" }, "sending phone notifications failed");
  });
}
