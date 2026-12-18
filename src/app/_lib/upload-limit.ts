import "server-only";
import { logger } from "@/platform/logging";
import { consumeRateLimit } from "@/platform/rate-limit/limiter";

/** Upload links one person may request in UPLOAD_WINDOW_SECONDS (photos and documents together). */
export const UPLOADS_PER_WINDOW = 30;
const UPLOAD_WINDOW_SECONDS = 10 * 60;

/**
 * Returns a message when someone has asked for too many upload links recently
 * (stops one account filling storage), or null to go ahead. If the counter
 * itself fails, the upload goes ahead (logged).
 */
export async function uploadLimitMessage(userId: string): Promise<string | null> {
  try {
    const r = await consumeRateLimit("uploads.start", userId, UPLOADS_PER_WINDOW, UPLOAD_WINDOW_SECONDS);
    if (r.allowed) return null;
    const minutes = Math.max(1, Math.ceil(r.retryAfterSeconds / 60));
    return `You've uploaded a lot of files in a short time. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`;
  } catch (error) {
    logger.warn({ err: error, module: "storage", operation: "upload_limit" }, "upload counter unavailable; allowing the upload");
    return null;
  }
}
