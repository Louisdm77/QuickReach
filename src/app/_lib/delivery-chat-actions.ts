"use server";

import { getActor } from "@/modules/identity/server";
import {
  getDeliveryChat, markDeliveryChatRead, sendDeliveryChatMessage, updateDeliveryChatPresence,
} from "@/modules/logistics/server";
import { currentRequestId } from "@/platform/request";

export async function getDeliveryChatAction(reference: string) {
  const actor = await getActor().catch(() => null);
  if (!actor) return { messages: [], otherParticipant: null, error: "Please sign in again." };
  try {
    const snapshot = await getDeliveryChat(actor, reference);
    return {
      messages: snapshot.messages.map((message) => ({ ...message, mine: message.senderUserId === actor.userId })),
      otherParticipant: snapshot.otherParticipant,
      error: null,
    };
  } catch {
    return { messages: [], otherParticipant: null, error: "Chat is unavailable for this delivery." };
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

export async function markDeliveryChatReadAction(reference: string, messageIds: string[]) {
  const actor = await getActor().catch(() => null);
  if (!actor) return { ok: false as const };
  try {
    await markDeliveryChatRead(actor, reference, messageIds);
    return { ok: true as const };
  } catch {
    return { ok: false as const };
  }
}

export async function updateDeliveryChatPresenceAction(reference: string, typing: boolean) {
  const actor = await getActor().catch(() => null);
  if (!actor) return { ok: false as const };
  try {
    await updateDeliveryChatPresence(actor, reference, typing);
    return { ok: true as const };
  } catch {
    return { ok: false as const };
  }
}
