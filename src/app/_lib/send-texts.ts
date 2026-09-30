import "server-only";
import { after } from "next/server";
import { sendQueuedPush, sendQueuedSms } from "@/modules/notifications/server";
import { logger } from "@/platform/logging";

/**
 * Sends any queued text messages and phone notifications once the current
 * response has gone out, so nobody waits for the providers. Called after
 * actions that queue messages, and on busy pages (which also retries any that
 * failed earlier).
 */
export function sendTextsSoon(): void {
  after(async () => {
    const [texts, pushes] = await Promise.allSettled([sendQueuedSms(), sendQueuedPush()]);
    if (texts.status === "rejected") logger.warn({ err: texts.reason, module: "notifications" }, "sending queued texts failed");
    if (pushes.status === "rejected") logger.warn({ err: pushes.reason, module: "notifications" }, "sending phone notifications failed");
  });
}
