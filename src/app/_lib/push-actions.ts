"use server";

import { headers } from "next/headers";
import { getSession } from "@/modules/identity/server";
import { removePushSubscription, savePushSubscription } from "@/modules/notifications/server";
import { logger } from "@/platform/logging";

type Device = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };

/** This phone or computer said yes to notifications: remember it for the signed-in person. */
export async function savePushAction(device: Device): Promise<{ ok: boolean }> {
  const session = await getSession();
  if (!session) return { ok: false };
  const endpoint = typeof device?.endpoint === "string" ? device.endpoint : "";
  const p256dh = typeof device?.keys?.p256dh === "string" ? device.keys.p256dh : "";
  const auth = typeof device?.keys?.auth === "string" ? device.keys.auth : "";
  try {
    await savePushSubscription(session.userId, { endpoint, p256dh, auth }, (await headers()).get("user-agent"));
    return { ok: true };
  } catch (error) {
    logger.warn({ err: error, operation: "save_push" }, "could not save push subscription");
    return { ok: false };
  }
}

/** Notifications turned off on this device. */
export async function removePushAction(endpoint: string): Promise<{ ok: boolean }> {
  const session = await getSession();
  if (!session || typeof endpoint !== "string") return { ok: false };
  await removePushSubscription(session.userId, endpoint);
  return { ok: true };
}
