import "server-only";

import { authorize, type Actor } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { emitEvent } from "@/platform/events";
import { queuePush } from "@/modules/notifications/server";
import { AppError, NotFoundError, ValidationError } from "@/platform/errors";

export type DeliveryChatMessage = {
  id: string;
  senderUserId: string;
  body: string;
  createdAt: Date;
};

async function authorizeChat(actor: Actor, reference: string) {
  const [row] = await db()<{
    id: string;
    organization_id: string;
    status: string;
    sender_user_id: string | null;
    driver_user_id: string | null;
    assigned_driver_id: string | null;
  }[]>`
    select d.id, d.organization_id, d.status, coalesce(c.user_id, request.requested_by_user_id) as sender_user_id, rider.user_id as driver_user_id, d.assigned_driver_id
    from logistics.deliveries d
    left join commerce.fulfillments f on f.id = d.fulfillment_id
    left join commerce.orders o on o.id = f.order_id
    left join identity.customers c on c.id = o.customer_id
    left join logistics.delivery_requests request on request.id = d.delivery_request_id
    left join fleet.drivers rider on rider.id = d.assigned_driver_id
    where d.reference = ${reference}`;
  if (!row) throw NotFoundError("delivery");
  const active = ["assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning"].includes(row.status);
  const customer = Boolean(row.sender_user_id && actor.userId === row.sender_user_id);
  const rider = Boolean(row.driver_user_id && actor.userId === row.driver_user_id && row.assigned_driver_id);
  if ((!customer && !rider) || !active) throw new AppError("forbidden", "delivery.chat_unavailable", "This chat is only available to the sender/customer and the currently assigned rider while the delivery is active.");
  if (rider) authorize(actor, "deliveries.update_status", { assignedDriverId: row.assigned_driver_id });
  if (customer && actor.customerId) authorize(actor, "customer.deliveries.track", { customerId: actor.customerId });
  return row;
}

export async function getDeliveryChat(actor: Actor, reference: string): Promise<DeliveryChatMessage[]> {
  const delivery = await authorizeChat(actor, reference);
  return db()<DeliveryChatMessage[]>`
    select id, sender_user_id as "senderUserId", body, created_at as "createdAt"
    from logistics.delivery_chat_messages
    where delivery_id = ${delivery.id}
    order by created_at desc, id desc
    limit 100`;
}

export async function sendDeliveryChatMessage(actor: Actor, reference: string, rawBody: string, requestId: string): Promise<DeliveryChatMessage> {
  const body = rawBody.trim();
  if (body.length < 1 || body.length > 2000) throw ValidationError("delivery.chat_message", "Write a message of up to 2,000 characters.");
  const delivery = await authorizeChat(actor, reference);
  const isSender = actor.userId === delivery.sender_user_id;
  return withTransaction({ actorId: actor.userId, actorType: !isSender && actor.driverId ? "driver" : "user", requestId }, async (tx) => {
    const [locked] = await tx<{ status: string; assigned_driver_id: string | null }[]>`
      select status, assigned_driver_id from logistics.deliveries where id = ${delivery.id} for update`;
    if (!locked || !["assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning"].includes(locked.status)) {
      throw new AppError("forbidden", "delivery.chat_closed", "This delivery chat is closed.");
    }
    if (!isSender && actor.driverId && locked.assigned_driver_id !== actor.driverId) throw NotFoundError("delivery");
    const [message] = await tx<DeliveryChatMessage[]>`
      insert into logistics.delivery_chat_messages (delivery_id, sender_user_id, body)
      values (${delivery.id}, ${actor.userId}, ${body})
      returning id, sender_user_id as "senderUserId", body, created_at as "createdAt"`;
    const eventId = await emitEvent(tx, { type: "delivery.chat_message", aggregateType: "delivery", aggregateId: delivery.id, organizationId: delivery.organization_id, payload: { reference, senderUserId: actor.userId } });
    const recipientUserId = isSender ? delivery.driver_user_id : delivery.sender_user_id;
    if (recipientUserId) await queuePush(tx, { userIds: [recipientUserId], template: "delivery.chat_message", sourceEventId: eventId, message: { title: "New delivery message", body: body.length > 120 ? `${body.slice(0, 117)}...` : body, url: "/" } });
    return message!;
  });
}
