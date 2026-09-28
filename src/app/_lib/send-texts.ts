import "server-only";
import { after } from "next/server";
import { sendQueuedSms } from "@/modules/notifications/server";
import { logger } from "@/platform/logging";

/**
 * Sends any queued text messages once the current response has gone out, so
 * nobody waits for the SMS provider. Called after actions that queue texts,
 * and on busy pages (which also retries any that failed earlier).
 */
export function sendTextsSoon(): void {
  after(async () => {
    try {
      await sendQueuedSms();
    } catch (error) {
      logger.warn({ err: error, module: "notifications" }, "sending queued texts failed");
    }
  });
}
