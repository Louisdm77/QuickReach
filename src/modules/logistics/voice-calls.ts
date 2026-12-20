import "server-only";
import { deliveryPageFor } from "./delivery-link";

import { createHmac, randomUUID } from "node:crypto";
import { authorize, type Actor } from "@/modules/access";
import { AppError, NotFoundError } from "@/platform/errors";
import { db, withTransaction } from "@/platform/db";
import { emitEvent } from "@/platform/events";
import { queuePush } from "@/modules/notifications/server";

const ACTIVE_STATUSES = ["assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning"];
const RING_SECONDS = 35;
const TOKEN_SECONDS = 2 * 60 * 60;

type VoiceAccess = {
  id: string;
  status: string;
  organization_id: string;
  sender_user_id: string | null;
  driver_user_id: string | null;
  assigned_driver_id: string | null;
  order_reference: string | null;
  org_slug: string | null;
};

async function authorizeVoice(actor: Actor, reference: string): Promise<VoiceAccess> {
  const [row] = await db()<VoiceAccess[]>`
    select d.id, d.status, d.organization_id,
      coalesce(c.user_id, request.requested_by_user_id) as sender_user_id,
      rider.user_id as driver_user_id, d.assigned_driver_id, o.reference as order_reference, owner_org.slug::text as org_slug
    from logistics.deliveries d
    left join org.organizations owner_org on owner_org.id = d.organization_id
    left join commerce.fulfillments f on f.id = d.fulfillment_id
    left join commerce.orders o on o.id = f.order_id
    left join identity.customers c on c.id = o.customer_id
    left join logistics.delivery_requests request on request.id = d.delivery_request_id
    left join fleet.drivers rider on rider.id = d.assigned_driver_id
    where d.reference = ${reference}`;
  if (!row) throw NotFoundError("delivery");
  const sender = Boolean(row.sender_user_id && actor.userId === row.sender_user_id);
  const rider = Boolean(row.driver_user_id && actor.userId === row.driver_user_id && row.assigned_driver_id);
  if ((!sender && !rider) || !ACTIVE_STATUSES.includes(row.status)) {
    throw new AppError("forbidden", "delivery.voice_unavailable", "Voice calls are only available to the sender/customer and the currently assigned rider while the delivery is active.");
  }
  if (rider) authorize(actor, "deliveries.update_status", { assignedDriverId: row.assigned_driver_id });
  if (sender && actor.customerId) authorize(actor, "customer.deliveries.track", { customerId: actor.customerId });
  return row;
}

function livekitCredentials() {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const serverUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
  if (!apiKey || !apiSecret || !serverUrl || !serverUrl.startsWith("wss://")) {
    throw new AppError("integration", "livekit.not_configured", "Voice calling is not configured yet. Please try again later.");
  }
  return { apiKey, apiSecret, serverUrl };
}

function encodeBase64Url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

async function createRoomToken(roomName: string, actor: Actor) {
  const { apiKey, apiSecret, serverUrl } = livekitCredentials();
  const now = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = encodeBase64Url(JSON.stringify({
    iss: apiKey,
    sub: actor.userId,
    nbf: now - 5,
    exp: now + TOKEN_SECONDS,
    video: { room: roomName, roomJoin: true, canPublish: true, canPublishSources: ["microphone"], canSubscribe: true, canPublishData: false },
  }));
  const signingInput = `${header}.${payload}`;
  const signature = createHmac("sha256", apiSecret).update(signingInput).digest("base64url");
  return { token: `${signingInput}.${signature}`, serverUrl };
}

export type DeliveryVoiceCallState = {
  id: string;
  status: "ringing" | "accepted" | "declined" | "missed" | "ended";
  direction: "incoming" | "outgoing";
  otherParticipantName: string;
  expiresAt: Date;
};

export async function getDeliveryVoiceCall(actor: Actor, reference: string, requestId: string): Promise<DeliveryVoiceCallState | null> {
  const access = await authorizeVoice(actor, reference);
  await withTransaction({ actorId: actor.userId, actorType: actor.userId === access.sender_user_id ? "user" : "driver", requestId }, async (tx) => {
    const expired = await tx<{ id: string; caller_user_id: string; callee_user_id: string }[]>`
      update logistics.delivery_voice_calls
      set status = 'missed', ended_at = now()
      where delivery_id = ${access.id} and status = 'ringing' and expires_at <= now()
      returning id, caller_user_id, callee_user_id`;
    for (const call of expired) {
      const eventId = await emitEvent(tx, {
        type: "delivery.voice_call_missed",
        aggregateType: "delivery",
        aggregateId: access.id,
        organizationId: access.organization_id,
        payload: { reference, callId: call.id },
      });
      await queuePush(tx, {
        userIds: [call.caller_user_id],
        template: "delivery.voice_call_missed",
        sourceEventId: eventId,
        message: {
          title: "Missed delivery call",
          body: "The other participant didn't answer your call.",
          url: deliveryPageFor(call.caller_user_id, { reference, ...access }),
        },
      });
    }
    await tx`
      update logistics.delivery_voice_calls set status = 'ended', ended_at = now()
      where delivery_id = ${access.id} and status = 'accepted' and expires_at <= now()`;
    await tx`
      update logistics.delivery_voice_calls
      set status = 'ended', ended_at = now()
      where delivery_id = ${access.id} and status in ('ringing', 'accepted')
        and not (
          (caller_user_id = ${access.sender_user_id} and callee_user_id = ${access.driver_user_id})
          or (caller_user_id = ${access.driver_user_id} and callee_user_id = ${access.sender_user_id})
        )`;
  });
  const [row] = await db()<{
    id: string; status: DeliveryVoiceCallState["status"]; caller_user_id: string;
    callee_user_id: string; expires_at: Date; other_name: string | null;
  }[]>`
    select call.id, call.status, call.caller_user_id, call.callee_user_id, call.expires_at,
      other_user.display_name as other_name
    from logistics.delivery_voice_calls call
    join identity.users other_user
      on other_user.id = case when call.caller_user_id = ${actor.userId} then call.callee_user_id else call.caller_user_id end
    where call.delivery_id = ${access.id}
      and (call.status = 'accepted' or call.created_at > now() - interval '2 minutes')
      and call.status in ('ringing', 'accepted', 'declined', 'missed')
      and (call.caller_user_id = ${actor.userId} or call.callee_user_id = ${actor.userId})
    order by call.created_at desc limit 1`;
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    direction: row.caller_user_id === actor.userId ? "outgoing" : "incoming",
    otherParticipantName: row.other_name ?? "the other participant",
    expiresAt: row.expires_at,
  };
}

export async function startDeliveryVoiceCall(actor: Actor, reference: string, requestId: string) {
  const access = await authorizeVoice(actor, reference);
  const isSender = actor.userId === access.sender_user_id;
  const calleeUserId = isSender ? access.driver_user_id : access.sender_user_id;
  if (!calleeUserId) throw new AppError("conflict", "delivery.voice_no_recipient", "The other participant is not available for a call.");
  const roomName = `delivery-${access.id}-${randomUUID()}`;
  const call = await withTransaction({ actorId: actor.userId, actorType: isSender ? "user" : "driver", requestId }, async (tx) => {
    const [locked] = await tx<{ status: string; assigned_driver_id: string | null }[]>`
      select status, assigned_driver_id from logistics.deliveries where id = ${access.id} for update`;
    if (!locked || !ACTIVE_STATUSES.includes(locked.status) || locked.assigned_driver_id !== access.assigned_driver_id || (!isSender && locked.assigned_driver_id !== actor.driverId)) {
      throw new AppError("conflict", "delivery.voice_changed", "This delivery is no longer available for a call.");
    }
    await tx`update logistics.delivery_voice_calls set status = 'missed', ended_at = now() where delivery_id = ${access.id} and status = 'ringing' and expires_at <= now()`;
    await tx`update logistics.delivery_voice_calls set status = 'ended', ended_at = now() where delivery_id = ${access.id} and status = 'accepted' and expires_at <= now()`;
    await tx`update logistics.delivery_voice_calls
      set status = 'ended', ended_at = now()
      where delivery_id = ${access.id} and status in ('ringing', 'accepted')
        and not (
          (caller_user_id = ${access.sender_user_id} and callee_user_id = ${access.driver_user_id})
          or (caller_user_id = ${access.driver_user_id} and callee_user_id = ${access.sender_user_id})
        )`;
    const [existing] = await tx<{ id: string }[]>`
      select id from logistics.delivery_voice_calls
      where delivery_id = ${access.id} and status in ('ringing', 'accepted')
      limit 1`;
    if (existing) throw new AppError("conflict", "delivery.voice_busy", "A call is already in progress for this delivery.");
    const [created] = await tx<{ id: string }[]>`
      insert into logistics.delivery_voice_calls
        (delivery_id, caller_user_id, callee_user_id, room_name, expires_at)
      values (${access.id}, ${actor.userId}, ${calleeUserId}, ${roomName}, now() + (${RING_SECONDS} * interval '1 second'))
      returning id`;
    const eventId = await emitEvent(tx, {
      type: "delivery.voice_call",
      aggregateType: "delivery",
      aggregateId: access.id,
      organizationId: access.organization_id,
      payload: { reference, callerUserId: actor.userId },
    });
    await queuePush(tx, {
      userIds: [calleeUserId],
      template: "delivery.voice_call",
      sourceEventId: eventId,
      message: { title: "Incoming Doorly call", body: "Someone is calling you about a delivery.", url: deliveryPageFor(calleeUserId, { reference, ...access }) },
    });
    return created!;
  });
  return { callId: call.id, ...(await createRoomToken(roomName, actor)) };
}

export async function acceptDeliveryVoiceCall(actor: Actor, reference: string, callId: string, requestId: string) {
  const access = await authorizeVoice(actor, reference);
  const [row] = await db()<{
    id: string; caller_user_id: string; callee_user_id: string; room_name: string; status: string;
  }[]>`
    select id, caller_user_id, callee_user_id, room_name, status
    from logistics.delivery_voice_calls where id = ${callId} and delivery_id = ${access.id} and expires_at > now()`;
  if (!row || row.callee_user_id !== actor.userId || row.status !== "ringing") {
    throw new AppError("forbidden", "delivery.voice_not_invited", "This call invitation is no longer available.");
  }
  await withTransaction({ actorId: actor.userId, actorType: actor.userId === access.sender_user_id ? "user" : "driver", requestId }, async (tx) => {
    const [updated] = await tx<{ id: string }[]>`
      update logistics.delivery_voice_calls set status = 'accepted', accepted_at = now(), expires_at = now() + interval '2 hours'
      where id = ${callId} and delivery_id = ${access.id} and callee_user_id = ${actor.userId}
        and status = 'ringing' and expires_at > now()
      returning id`;
    if (!updated) throw new AppError("conflict", "delivery.voice_expired", "This call invitation has expired.");
  });
  return { callId, ...(await createRoomToken(row.room_name, actor)) };
}

export async function declineDeliveryVoiceCall(actor: Actor, reference: string, callId: string, requestId: string) {
  const access = await authorizeVoice(actor, reference);
  await withTransaction({ actorId: actor.userId, actorType: actor.userId === access.sender_user_id ? "user" : "driver", requestId }, async (tx) => {
    await tx`
      update logistics.delivery_voice_calls set status = 'declined', ended_at = now()
      where id = ${callId} and delivery_id = ${access.id} and callee_user_id = ${actor.userId} and status = 'ringing'`;
  });
}

export async function endDeliveryVoiceCall(actor: Actor, reference: string, callId: string, requestId: string) {
  const access = await authorizeVoice(actor, reference);
  await withTransaction({ actorId: actor.userId, actorType: actor.userId === access.sender_user_id ? "user" : "driver", requestId }, async (tx) => {
    await tx`
      update logistics.delivery_voice_calls set status = 'ended', ended_at = now()
      where id = ${callId} and delivery_id = ${access.id}
        and (caller_user_id = ${actor.userId} or callee_user_id = ${actor.userId})
        and status in ('ringing', 'accepted')`;
  });
}

export async function getDeliveryVoiceToken(actor: Actor, reference: string, callId: string) {
  const access = await authorizeVoice(actor, reference);
  const [row] = await db()<{
    room_name: string; status: string; caller_user_id: string; callee_user_id: string;
  }[]>`
    select room_name, status, caller_user_id, callee_user_id
    from logistics.delivery_voice_calls where id = ${callId} and delivery_id = ${access.id} and expires_at > now()`;
  if (!row || row.status !== "accepted" || (row.caller_user_id !== actor.userId && row.callee_user_id !== actor.userId)) {
    throw new AppError("forbidden", "delivery.voice_token_denied", "You cannot join this call.");
  }
  return { callId, ...(await createRoomToken(row.room_name, actor)) };
}
