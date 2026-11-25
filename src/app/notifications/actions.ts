"use server";

import { getSession } from "@/modules/identity/server";
import { markMyNotificationsRead } from "@/modules/notifications/server";

/** Called once the list is on screen: everything shown counts as read. */
export async function markNotificationsReadAction(): Promise<void> {
  const session = await getSession();
  if (!session) return;
  await markMyNotificationsRead(session.userId);
}
