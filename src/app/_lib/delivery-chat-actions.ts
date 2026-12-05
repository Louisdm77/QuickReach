"use server";

import { getActor } from "@/modules/identity/server";
import { getDeliveryChat, sendDeliveryChatMessage } from "@/modules/logistics/server";
import { currentRequestId } from "@/platform/request";

export async function getDeliveryChatAction(reference: string) {
  const actor = await getActor().catch(() => null);
  if (!actor) return { messages: [], error: "Please sign in again." };
  try {
    const messages = await getDeliveryChat(actor, reference);
    return { messages: messages.map((message) => ({ ...message, mine: message.senderUserId === actor.userId })), error: null };
  } catch {
    return { messages: [], error: "Chat is unavailable for this delivery." };
  }
}

export async function sendDeliveryChatAction(reference: string, body: string) {
  const actor = await getActor().catch(() => null);
  if (!actor) return { ok: false as const, error: "Please sign in again." };
  try {
    const message = await sendDeliveryChatMessage(actor, reference, body, await currentRequestId());
    return { ok: true as const, message: { ...message, mine: true } };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Message could not be sent." };
  }
}
