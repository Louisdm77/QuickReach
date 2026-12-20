import "server-only";
import { deliveryPageFor } from "./delivery-link";

import { authorize, type Actor } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { emitEvent } from "@/platform/events";
import { queuePush } from "@/modules/notifications/server";
import { publicObjectUrl } from "@/platform/storage";
import { AppError, ConflictError, NotFoundError, ValidationError } from "@/platform/errors";

export type DeliveryChatMessage = {
  id: string;
  senderUserId: string;
  body: string;
  createdAt: Date;
  deliveredAt: Date | null;
  readAt: Date | null;
};

type ChatAccess = {
  id: string;
  organization_id: string;
  status: string;
  sender_user_id: string | null;
  driver_user_id: string | null;
  assigned_driver_id: string | null;
  chat_session_id: string;
  order_reference: string | null;
  org_slug: string | null;
  other_user_id: string;
  other_name: string;
  other_avatar_url: string | null;
  is_sender: boolean;
};

const ACTIVE_STATUSES = ["assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning"];

async function authorizeChat(actor: Actor, reference: string): Promise<ChatAccess> {
  const [row] = await db()<{
    id: string; organization_id: string; status: string; order_reference: string | null; org_slug: string | null; sender_user_id: string | null;
    driver_user_id: string | null; assigned_driver_id: string | null; chat_session_id: string;
    sender_name: string | null; driver_name: string | null; driver_photo_path: string | null; sender_photo_path: string | null; sender_avatar: string | null; driver_avatar: string | null;
  }[]>`
    select d.id, d.organization_id, d.status, d.chat_session_id, o.reference as order_reference, owner_org.slug::text as org_slug,
      coalesce(c.user_id, request.requested_by_user_id) as sender_user_id,
      rider.user_id as driver_user_id, d.assigned_driver_id,
      sender.display_name as sender_name, driver_user.display_name as driver_name,
      rider.profile_photo_path as driver_photo_path,
      sender.profile_photo_path as sender_photo_path,
      sender_auth.raw_user_meta_data->>'avatar_url' as sender_avatar,
      driver_auth.raw_user_meta_data->>'avatar_url' as driver_avatar
    from logistics.deliveries d
    left join commerce.fulfillments f on f.id = d.fulfillment_id
    left join commerce.orders o on o.id = f.order_id
    left join identity.customers c on c.id = o.customer_id
    left join logistics.delivery_requests request on request.id = d.delivery_request_id
    left join fleet.drivers rider on rider.id = d.assigned_driver_id
    left join identity.users sender on sender.id = coalesce(c.user_id, request.requested_by_user_id)
    left join identity.users driver_user on driver_user.id = rider.user_id
    left join auth.users sender_auth on sender_auth.id = coalesce(c.user_id, request.requested_by_user_id)
    left join auth.users driver_auth on driver_auth.id = rider.user_id
    left join org.organizations owner_org on owner_org.id = d.organization_id
    where d.reference = ${reference}`;
  if (!row) throw NotFoundError("delivery");
  const isSender = Boolean(row.sender_user_id && actor.userId === row.sender_user_id);
  const isRider = Boolean(row.driver_user_id && actor.userId === row.driver_user_id && row.assigned_driver_id);
  if ((!isSender && !isRider) || !ACTIVE_STATUSES.includes(row.status)) {
    throw new AppError("forbidden", "delivery.chat_unavailable", "This chat is only available to the sender/customer and the currently assigned rider while the delivery is active.");
  }
  if (isRider) authorize(actor, "deliveries.update_status", { assignedDriverId: row.assigned_driver_id });
  if (isSender && actor.customerId) authorize(actor, "customer.deliveries.track", { customerId: actor.customerId });

  const riderPhotoUrl = isSender && row.driver_photo_path ? await publicObjectUrl("rider-photos", row.driver_photo_path) : null;
  const userPhotoUrl = !isSender && row.sender_photo_path ? await publicObjectUrl("user-photos", row.sender_photo_path) : null;
  const socialAvatar = isSender ? row.driver_avatar : row.sender_avatar;
  const safeSocialAvatar = socialAvatar?.startsWith("https://") ? socialAvatar : null;
  const avatarUrl = riderPhotoUrl ?? userPhotoUrl ?? safeSocialAvatar;
  return {
    id: row.id, organization_id: row.organization_id, status: row.status,
    order_reference: row.order_reference, org_slug: row.org_slug,
    sender_user_id: row.sender_user_id, driver_user_id: row.driver_user_id,
    assigned_driver_id: row.assigned_driver_id, chat_session_id: row.chat_session_id,
    other_user_id: isSender ? row.driver_user_id! : row.sender_user_id!,
    other_name: (isSender ? row.driver_name : row.sender_name) ?? "Delivery participant",
    other_avatar_url: avatarUrl, is_sender: isSender,
  };
}

export async function getDeliveryChat(actor: Actor, reference: string) {
  const delivery = await authorizeChat(actor, reference);
  if (delivery.is_sender) {
    await db()`
      update logistics.delivery_chat_messages set delivered_at = coalesce(delivered_at, now())
      where delivery_id = ${delivery.id} and sender_user_id <> ${actor.userId}`;
  } else {
    await db()`
      update logistics.delivery_chat_messages set delivered_at = coalesce(delivered_at, now())
      where delivery_id = ${delivery.id} and chat_session_id = ${delivery.chat_session_id}
        and sender_user_id <> ${actor.userId}
        and exists (select 1 from logistics.deliveries d where d.id = ${delivery.id}
          and d.assigned_driver_id = ${delivery.assigned_driver_id} and d.chat_session_id = ${delivery.chat_session_id})`;
  }
  const messages = delivery.is_sender
    ? await db()<DeliveryChatMessage[]>`
        select id, sender_user_id as "senderUserId", body, created_at as "createdAt",
          delivered_at as "deliveredAt", read_at as "readAt"
        from logistics.delivery_chat_messages
        where delivery_id = ${delivery.id}
        order by created_at desc, id desc limit 100`
    : await db()<DeliveryChatMessage[]>`
        select id, sender_user_id as "senderUserId", body, created_at as "createdAt",
          delivered_at as "deliveredAt", read_at as "readAt"
        from logistics.delivery_chat_messages
        where delivery_id = ${delivery.id} and chat_session_id = ${delivery.chat_session_id}
          and exists (select 1 from logistics.deliveries d where d.id = ${delivery.id}
            and d.assigned_driver_id = ${delivery.assigned_driver_id} and d.chat_session_id = ${delivery.chat_session_id})
        order by created_at desc, id desc limit 100`;
  const [presence] = await db()<{
    last_seen_at: Date | null; typing_until: Date | null;
  }[]>`
    select last_seen_at, typing_until from logistics.delivery_chat_presence
    where delivery_id = ${delivery.id} and user_id = ${delivery.other_user_id}
      and chat_session_id = ${delivery.chat_session_id}`;
  const now = Date.now();
  const lastSeen = presence?.last_seen_at ? new Date(presence.last_seen_at).getTime() : 0;
  return {
    messages,
    otherParticipant: {
      name: delivery.other_name,
      avatarUrl: delivery.other_avatar_url,
      online: now - lastSeen < 45_000,
      typing: Boolean(presence?.typing_until && new Date(presence.typing_until).getTime() > now),
      lastSeenAt: presence?.last_seen_at ?? null,
    },
  };
}

export async function markDeliveryChatRead(actor: Actor, reference: string, messageIds: string[]): Promise<void> {
  if (!Array.isArray(messageIds) || messageIds.length === 0) return;
  const ids = [...new Set(messageIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 100);
  if (ids.length === 0) return;
  const delivery = await authorizeChat(actor, reference);
  if (delivery.is_sender) {
    await db()`
      update logistics.delivery_chat_messages set read_at = coalesce(read_at, now())
      where delivery_id = ${delivery.id} and id = any(${ids}::uuid[])
        and sender_user_id <> ${actor.userId} and read_at is null`;
  } else {
    await db()`
      update logistics.delivery_chat_messages set read_at = coalesce(read_at, now())
      where delivery_id = ${delivery.id} and chat_session_id = ${delivery.chat_session_id}
        and id = any(${ids}::uuid[]) and sender_user_id <> ${actor.userId} and read_at is null
        and exists (select 1 from logistics.deliveries d where d.id = ${delivery.id}
          and d.assigned_driver_id = ${delivery.assigned_driver_id} and d.chat_session_id = ${delivery.chat_session_id})`;
  }
}

export async function updateDeliveryChatPresence(actor: Actor, reference: string, typing: boolean): Promise<void> {
  const delivery = await authorizeChat(actor, reference);
  await db()`
    insert into logistics.delivery_chat_presence
      (delivery_id, user_id, chat_session_id, last_seen_at, typing_until)
    values (
      ${delivery.id}, ${actor.userId}, ${delivery.chat_session_id}, now(),
      case when ${typing} then now() + interval '5 seconds' else null end
    )
    on conflict (delivery_id, user_id) do update
      set chat_session_id = excluded.chat_session_id,
          last_seen_at = now(), typing_until = excluded.typing_until
    where exists (select 1 from logistics.deliveries d where d.id = excluded.delivery_id
      and d.assigned_driver_id = ${delivery.assigned_driver_id} and d.chat_session_id = excluded.chat_session_id)`;
}

/** Messages one person may send in one delivery chat per minute (stops flooding). */
export const CHAT_MESSAGES_PER_MINUTE = 20;

export async function sendDeliveryChatMessage(actor: Actor, reference: string, rawBody: string, requestId: string): Promise<DeliveryChatMessage> {
  const body = rawBody.trim();
  if (body.length < 1 || body.length > 2000) throw ValidationError("delivery.chat_message", "Write a message of up to 2,000 characters.");
  const delivery = await authorizeChat(actor, reference);
  const isSender = actor.userId === delivery.sender_user_id;
  return withTransaction({ actorId: actor.userId, actorType: !isSender && actor.driverId ? "driver" : "user", requestId }, async (tx) => {
    const [locked] = await tx<{ status: string; assigned_driver_id: string | null; chat_session_id: string }[]>`
      select status, assigned_driver_id, chat_session_id from logistics.deliveries where id = ${delivery.id} for update`;
    if (!locked || !ACTIVE_STATUSES.includes(locked.status)) {
      throw new AppError("forbidden", "delivery.chat_closed", "This delivery chat is closed.");
    }
    if (!isSender && actor.driverId && locked.assigned_driver_id !== actor.driverId) throw NotFoundError("delivery");
    const [{ recent } = { recent: 0 }] = await tx<{ recent: number }[]>`
      select count(*)::int as recent from logistics.delivery_chat_messages
      where delivery_id = ${delivery.id} and sender_user_id = ${actor.userId} and created_at > now() - interval '1 minute'`;
    if (recent >= CHAT_MESSAGES_PER_MINUTE) throw ConflictError("delivery.chat_slow_down", "You're sending messages very fast. Please wait a moment.");
    const [message] = await tx<DeliveryChatMessage[]>`
      insert into logistics.delivery_chat_messages (delivery_id, chat_session_id, sender_user_id, body)
      values (${delivery.id}, ${locked.chat_session_id}, ${actor.userId}, ${body})
      returning id, sender_user_id as "senderUserId", body, created_at as "createdAt",
        delivered_at as "deliveredAt", read_at as "readAt"`;
    const eventId = await emitEvent(tx, { type: "delivery.chat_message", aggregateType: "delivery", aggregateId: delivery.id, organizationId: delivery.organization_id, payload: { reference, senderUserId: actor.userId } });
    const [currentRider] = isSender && locked.assigned_driver_id
      ? await tx<{ user_id: string }[]>`select user_id from fleet.drivers where id = ${locked.assigned_driver_id}`
      : [];
    const recipientUserId = isSender ? currentRider?.user_id : delivery.sender_user_id;
    if (recipientUserId) await queuePush(tx, { userIds: [recipientUserId], template: "delivery.chat_message", sourceEventId: eventId, message: { title: "New delivery message", body: body.length > 120 ? body.slice(0, 117) + "..." : body, url: deliveryPageFor(recipientUserId, { reference, driver_user_id: currentRider?.user_id ?? delivery.driver_user_id, order_reference: delivery.order_reference, org_slug: delivery.org_slug }) } });
    await tx`
      update logistics.delivery_chat_presence set typing_until = null, last_seen_at = now()
      where delivery_id = ${delivery.id} and user_id = ${actor.userId}`;
    return message!;
  });
}
