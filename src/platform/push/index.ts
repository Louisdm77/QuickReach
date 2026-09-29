import "server-only";
import webpush from "web-push";
import { getSetting, putSettingOnce } from "../settings";

/**
 * Phone notifications ("web push"): the browser on a phone or computer gives
 * us an address to post to, and its maker (Google, Apple, Mozilla) shows the
 * message even when QuickReach is closed.
 *
 * The app signs each message with its own key pair. The pair is made the
 * first time it's needed and kept in platform.settings, so nobody has to copy
 * keys around. VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the environment take
 * priority if they are ever set.
 */
export type PushSubscriptionKeys = { endpoint: string; p256dh: string; auth: string };
export type PushMessage = { title: string; body: string; url: string; tag?: string };

type Vapid = { publicKey: string; privateKey: string };
const SETTING = "push.vapid";
let cached: Vapid | null = null;

export async function pushKeys(): Promise<Vapid> {
  if (cached) return cached;
  const fromEnv = { publicKey: process.env.VAPID_PUBLIC_KEY ?? "", privateKey: process.env.VAPID_PRIVATE_KEY ?? "" };
  if (fromEnv.publicKey && fromEnv.privateKey) return (cached = fromEnv);
  const stored = await getSetting<Vapid>(SETTING);
  cached = stored ?? (await putSettingOnce<Vapid>(SETTING, webpush.generateVAPIDKeys()));
  return cached;
}

/** The public half, which the browser needs to subscribe. */
export async function pushPublicKey(): Promise<string> {
  return (await pushKeys()).publicKey;
}

/**
 * Sends one message to one browser. Returns "gone" when the browser has
 * dropped the subscription (the person turned notifications off or
 * uninstalled), so the caller can forget it. Other failures throw.
 */
export async function sendPush(to: PushSubscriptionKeys, message: PushMessage, contact: string): Promise<"sent" | "gone"> {
  const keys = await pushKeys();
  try {
    await webpush.sendNotification({ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, JSON.stringify(message), {
      vapidDetails: { subject: contact, publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 60 * 60 * 6,
      urgency: "high",
      timeout: 10_000,
    });
    return "sent";
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return "gone";
    throw error;
  }
}
