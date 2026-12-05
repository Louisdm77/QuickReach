"use server";

import { getActor } from "@/modules/identity/server";
import {
  acceptDeliveryVoiceCall, declineDeliveryVoiceCall, endDeliveryVoiceCall,
  getDeliveryVoiceCall, getDeliveryVoiceToken, startDeliveryVoiceCall,
} from "@/modules/logistics/voice-calls";
import { currentRequestId } from "@/platform/request";

async function actorOrError() {
  const actor = await getActor().catch(() => null);
  return actor ?? null;
}

export async function getDeliveryVoiceCallAction(reference: string) {
  const actor = await actorOrError();
  if (!actor) return { call: null, error: "Please sign in again." };
  try { return { call: await getDeliveryVoiceCall(actor, reference, await currentRequestId()), error: null }; }
  catch { return { call: null, error: "Voice calling is unavailable for this delivery." }; }
}

export async function startDeliveryVoiceCallAction(reference: string) {
  const actor = await actorOrError();
  if (!actor) return { ok: false as const, error: "Please sign in again." };
  try { return { ok: true as const, ...(await startDeliveryVoiceCall(actor, reference, await currentRequestId())) }; }
  catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : "Could not start the call." }; }
}

export async function acceptDeliveryVoiceCallAction(reference: string, callId: string) {
  const actor = await actorOrError();
  if (!actor) return { ok: false as const, error: "Please sign in again." };
  try { return { ok: true as const, ...(await acceptDeliveryVoiceCall(actor, reference, callId, await currentRequestId())) }; }
  catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : "Could not answer the call." }; }
}

export async function declineDeliveryVoiceCallAction(reference: string, callId: string) {
  const actor = await actorOrError();
  if (!actor) return { ok: false as const, error: "Please sign in again." };
  try { await declineDeliveryVoiceCall(actor, reference, callId, await currentRequestId()); return { ok: true as const }; }
  catch { return { ok: false as const, error: "Could not decline the call." }; }
}

export async function endDeliveryVoiceCallAction(reference: string, callId: string) {
  const actor = await actorOrError();
  if (!actor) return { ok: false as const, error: "Please sign in again." };
  try { await endDeliveryVoiceCall(actor, reference, callId, await currentRequestId()); return { ok: true as const }; }
  catch { return { ok: false as const, error: "Could not end the call." }; }
}

export async function getDeliveryVoiceTokenAction(reference: string, callId: string) {
  const actor = await actorOrError();
  if (!actor) return { ok: false as const, error: "Please sign in again." };
  try { return { ok: true as const, ...(await getDeliveryVoiceToken(actor, reference, callId)) }; }
  catch { return { ok: false as const, error: "Could not connect to the call." }; }
}
