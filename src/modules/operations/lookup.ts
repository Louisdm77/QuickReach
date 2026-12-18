import "server-only";
import { type Actor, authorize, decide, platformCityScope } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ForbiddenError, NotFoundError } from "@/platform/errors";
import { type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";
import { normalizePhone } from "@/platform/phone";

/**
 * Admin look-up: find any shop order or delivery, from any time, and see
 * everything about one in a single page. Read-only. City-limited staff only
 * see their cities; contact numbers and chat need their own permissions.
 */

export type LookupHit = {
  kind: "order" | "delivery";
  reference: string;
  status: string;
  city: string;
  /** Shop name (orders and shop deliveries) or "Personal send". */
  from: string;
  /** Customer or sender name. */
  customer: string | null;
  amount: MoneyDto;
  at: Date;
};

const MAX_HITS = 50;

function likeTerm(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function phoneOf(q: string): string | null {
  const digits = q.replace(/[\s()-]/g, "");
  return /^\+?\d{6,}$/.test(digits) ? (normalizePhone(digits) ?? digits) : null;
}

/**
 * Search every shop order and delivery by reference (order, delivery, request
 * or payment), or by the customer's or recipient's name, email or phone.
 */
export async function searchOrdersAndDeliveries(actor: Actor, raw: string): Promise<LookupHit[]> {
  const orderScope = platformCityScope(actor, "orders.view");
  const deliveryScope = platformCityScope(actor, "deliveries.view");
  if (orderScope === "none" && deliveryScope === "none") throw ForbiddenError("ops.lookup_forbidden");
  const q = raw.trim().slice(0, 80);
  if (q.length < 3) return [];
  const like = likeTerm(q);
  const phone = phoneOf(q);
  const exact = q.toUpperCase();
  const sql = db();
  const orderCities = orderScope === "all" ? null : orderScope;
  const deliveryCities = deliveryScope === "all" ? null : deliveryScope;

  const orders = orderScope === "none" ? [] : await sql<{ reference: string; status: string; city: string; shop: string; customer: string | null; total: bigint; currency: string; at: Date }[]>`
    select o.reference, o.status, c.name as city, org.display_name as shop, u.display_name as customer, o.total_minor as total, o.currency, o.placed_at as at
    from commerce.orders o
    join org.organizations org on org.id = o.organization_id
    join org.vendor_branches b on b.id = o.branch_id
    join geo.cities c on c.id = b.city_id
    left join identity.customers cu on cu.id = o.customer_id
    left join identity.users u on u.id = cu.user_id
    where (${orderCities}::uuid[] is null or b.city_id = any(${orderCities}::uuid[]))
      and (o.reference = ${exact}
           or exists (select 1 from finance.payment_intents i where i.order_id = o.id and i.provider_reference = ${q})
           or u.display_name ilike ${like} or u.email::text ilike ${like} or o.recipient_name ilike ${like}
           or (${phone}::text is not null and (u.phone_e164 = ${phone} or o.recipient_phone_e164 = ${phone})))
    order by o.placed_at desc
    limit ${MAX_HITS}`;

  const deliveries = deliveryScope === "none" ? [] : await sql<{ reference: string; status: string; city: string; shop: string; personal: boolean; customer: string | null; fee: bigint; currency: string; at: Date }[]>`
    select d.reference, d.status, c.name as city, org.display_name as shop, org.slug = 'personal-sends' as personal,
           coalesce(su.display_name, ou.display_name) as customer, d.fee_minor as fee, d.currency, d.created_at as at
    from logistics.deliveries d
    join org.organizations org on org.id = d.organization_id
    join geo.cities c on c.id = d.city_id
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    left join identity.customers sc on sc.id = r.sender_customer_id
    left join identity.users su on su.id = sc.user_id
    left join commerce.fulfillments f on f.id = d.fulfillment_id
    left join commerce.orders o on o.id = f.order_id
    left join identity.customers oc on oc.id = o.customer_id
    left join identity.users ou on ou.id = oc.user_id
    left join logistics.delivery_stops ds on ds.delivery_id = d.id and ds.kind = 'dropoff'
    where (${deliveryCities}::uuid[] is null or d.city_id = any(${deliveryCities}::uuid[]))
      and (d.reference = ${exact} or r.reference = ${exact} or o.reference = ${exact}
           or exists (select 1 from finance.payment_intents i where i.delivery_id = d.id and i.provider_reference = ${q})
           or su.display_name ilike ${like} or su.email::text ilike ${like} or ds.contact_name ilike ${like}
           or (${phone}::text is not null and (su.phone_e164 = ${phone} or ds.contact_phone_e164 = ${phone})))
    group by d.id, c.name, org.display_name, org.slug, su.display_name, ou.display_name
    order by d.created_at desc
    limit ${MAX_HITS}`;

  const hits: LookupHit[] = [
    ...orders.map((o) => ({ kind: "order" as const, reference: o.reference, status: o.status, city: o.city, from: o.shop, customer: o.customer, amount: toDto(money(o.total, o.currency as CurrencyCode)), at: o.at })),
    ...deliveries.map((d) => ({ kind: "delivery" as const, reference: d.reference, status: d.status, city: d.city, from: d.personal ? "Personal send" : d.shop, customer: d.customer, amount: toDto(money(d.fee, d.currency as CurrencyCode)), at: d.at })),
  ];
  return hits.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, MAX_HITS);
}

/** One line in a history: a status change, payment change or admin action. */
export type TimelineEntry = { at: Date; what: string; by: string; reason: string | null };

export type OpsPayment = { reference: string; status: string; amount: MoneyDto; refunded: MoneyDto; paidAt: Date | null; createdAt: Date };
export type OpsRefund = { status: string; amount: MoneyDto; reason: string; requestedAt: Date; completedAt: Date | null; attempts: number; providerStatus: string | null; providerRefundId: string | null };
export type OpsTicket = { reference: string; subject: string; status: string; createdAt: Date };

export type OpsOrderDetail = {
  reference: string;
  status: string;
  shop: string;
  branch: string;
  city: string;
  method: "delivery" | "pickup";
  customer: { name: string | null; email: string | null; phone: string | null };
  recipient: { name: string | null; phone: string | null } | null;
  items: { name: string; quantity: number; total: MoneyDto }[];
  subtotal: MoneyDto;
  deliveryFee: MoneyDto;
  serviceFee: MoneyDto;
  discount: MoneyDto;
  total: MoneyDto;
  customerNote: string | null;
  cancelReason: string | null;
  placedAt: Date;
  acceptedAt: Date | null;
  delivery: { reference: string; status: string } | null;
  payments: OpsPayment[];
  refunds: OpsRefund[];
  tickets: OpsTicket[];
  timeline: TimelineEntry[];
  /** Whether contact numbers were shown (needs deliveries.view_recipient_contact). */
  contactsShown: boolean;
};

const who = (actorType: string, name: string | null) => name ?? (actorType === "system" ? "Automatic" : actorType === "webhook" ? "Paystack" : actorType);

async function paymentsAndRefunds(where: { orderId: string } | { deliveryId: string }) {
  const sql = db();
  const filter = "orderId" in where ? sql`i.order_id = ${where.orderId}` : sql`i.delivery_id = ${where.deliveryId}`;
  const payments = await sql<{ id: string; reference: string; status: string; amount: bigint; refunded: bigint; currency: string; paid_at: Date | null; created_at: Date }[]>`
    select i.id, i.provider_reference as reference, i.status, i.amount_minor as amount, i.amount_refunded_minor as refunded, i.currency,
           i.succeeded_at as paid_at, i.created_at
    from finance.payment_intents i where ${filter} order by i.created_at`;
  const ids = payments.map((p) => p.id);
  const refunds = ids.length === 0 ? [] : await sql<{ status: string; amount: bigint; currency: string; reason: string; created_at: Date; completed_at: Date | null; attempts: number; provider_status: string | null; provider_refund_id: string | null }[]>`
    select status, amount_minor as amount, currency, reason, created_at, completed_at, attempts, provider_status, provider_refund_id
    from finance.refunds where payment_intent_id = any(${ids}::uuid[]) order by created_at`;
  const history = ids.length === 0 ? [] : await sql<{ at: Date; to_status: string; actor_type: string; name: string | null; reason: string | null }[]>`
    select h.occurred_at as at, h.to_status, h.actor_type, u.display_name as name, h.reason
    from finance.payment_status_history h left join identity.users u on u.id = h.actor_id
    where h.payment_intent_id = any(${ids}::uuid[])`;
  return {
    payments: payments.map((p) => ({
      reference: p.reference, status: p.status, amount: toDto(money(p.amount, p.currency as CurrencyCode)),
      refunded: toDto(money(p.refunded, p.currency as CurrencyCode)), paidAt: p.paid_at, createdAt: p.created_at,
    })),
    refunds: refunds.map((r) => ({
      status: r.status, amount: toDto(money(r.amount, r.currency as CurrencyCode)), reason: r.reason, requestedAt: r.created_at,
      completedAt: r.completed_at, attempts: r.attempts, providerStatus: r.provider_status, providerRefundId: r.provider_refund_id,
    })),
    timeline: [
      ...history.map((h) => ({ at: h.at, what: `Payment: ${h.to_status.replaceAll("_", " ")}`, by: who(h.actor_type, h.name), reason: h.reason })),
      ...refunds.map((r) => ({ at: r.created_at, what: "Refund asked for", by: "", reason: r.reason })),
      ...refunds.filter((r) => r.completed_at).map((r) => ({ at: r.completed_at!, what: `Refund ${r.status === "succeeded" ? "completed" : r.status}`, by: "Paystack", reason: null })),
    ],
  };
}

async function auditEntries(resourceType: string, resourceId: string): Promise<TimelineEntry[]> {
  const rows = await db()<{ at: Date; action: string; actor_type: string; name: string | null; reason: string | null }[]>`
    select a.occurred_at as at, a.action, a.actor_type, u.display_name as name, a.reason
    from platform.audit_log a left join identity.users u on u.id = a.actor_id
    where a.resource_type = ${resourceType} and a.resource_id = ${resourceId}`;
  return rows.map((r) => ({ at: r.at, what: r.action.replaceAll(".", " ").replaceAll("_", " "), by: who(r.actor_type, r.name), reason: r.reason }));
}

async function ticketsFor(where: { orderId: string } | { deliveryId: string }): Promise<OpsTicket[]> {
  const sql = db();
  const rows = await sql<{ reference: string; subject: string; status: string; created_at: Date }[]>`
    select reference, subject, status, created_at from engagement.support_tickets
    where ${"orderId" in where ? sql`order_id = ${where.orderId}` : sql`delivery_id = ${where.deliveryId}`}
    order by created_at desc`;
  return rows.map((t) => ({ reference: t.reference, subject: t.subject, status: t.status, createdAt: t.created_at }));
}

const byTime = (a: TimelineEntry, b: TimelineEntry) => a.at.getTime() - b.at.getTime();

/** Everything about one shop order, for admins with orders.view in its city. */
export async function getOrderForOps(actor: Actor, reference: string): Promise<OpsOrderDetail> {
  const sql = db();
  const [o] = await sql<{
    id: string; reference: string; status: string; shop: string; branch: string; city: string; city_id: string; method: "delivery" | "pickup";
    customer: string | null; email: string | null; phone: string | null; recipient_name: string | null; recipient_phone: string | null;
    subtotal: bigint; delivery_fee: bigint; service_fee: bigint; discount: bigint; total: bigint; currency: string;
    customer_note: string | null; cancel_reason: string | null; placed_at: Date; accepted_at: Date | null;
    delivery_ref: string | null; delivery_status: string | null;
  }[]>`
    select o.id, o.reference, o.status, org.display_name as shop, b.name as branch, c.name as city, b.city_id, o.fulfillment_method as method,
           u.display_name as customer, u.email::text as email, u.phone_e164 as phone, o.recipient_name, o.recipient_phone_e164 as recipient_phone,
           o.subtotal_minor as subtotal, o.delivery_fee_minor as delivery_fee, o.service_fee_minor as service_fee, o.discount_minor as discount,
           o.total_minor as total, o.currency, o.customer_note, o.cancel_reason, o.placed_at, o.accepted_at,
           d.reference as delivery_ref, d.status as delivery_status
    from commerce.orders o
    join org.organizations org on org.id = o.organization_id
    join org.vendor_branches b on b.id = o.branch_id
    join geo.cities c on c.id = b.city_id
    left join identity.customers cu on cu.id = o.customer_id
    left join identity.users u on u.id = cu.user_id
    left join commerce.fulfillments f on f.order_id = o.id
    left join logistics.deliveries d on d.fulfillment_id = f.id
    where o.reference = ${reference.trim().toUpperCase()}
    order by d.created_at desc nulls last
    limit 1`;
  if (!o) throw NotFoundError("order");
  authorize(actor, "orders.view", { cityId: o.city_id });
  const contactsShown = decide(actor, "deliveries.view_recipient_contact", { cityId: o.city_id }).allowed;
  const c = o.currency as CurrencyCode;
  const [items, history, money_, audit, tickets] = await Promise.all([
    sql<{ name: string; variant: string; quantity: number; total: bigint }[]>`
      select product_name as name, variant_name as variant, quantity, line_total_minor as total from commerce.order_items where order_id = ${o.id} order by id`,
    sql<{ at: Date; to_status: string; actor_type: string; name: string | null; reason: string | null }[]>`
      select h.occurred_at as at, h.to_status, h.actor_type, u.display_name as name, h.reason
      from commerce.order_status_history h left join identity.users u on u.id = h.actor_id where h.order_id = ${o.id}`,
    paymentsAndRefunds({ orderId: o.id }),
    auditEntries("order", o.id),
    ticketsFor({ orderId: o.id }),
  ]);
  return {
    reference: o.reference, status: o.status, shop: o.shop, branch: o.branch, city: o.city, method: o.method,
    customer: { name: o.customer, email: contactsShown ? o.email : null, phone: contactsShown ? o.phone : null },
    recipient: o.recipient_name || o.recipient_phone ? { name: o.recipient_name, phone: contactsShown ? o.recipient_phone : null } : null,
    items: items.map((i) => ({ name: i.variant && i.variant !== i.name ? `${i.name} (${i.variant})` : i.name, quantity: i.quantity, total: toDto(money(i.total, c)) })),
    subtotal: toDto(money(o.subtotal, c)), deliveryFee: toDto(money(o.delivery_fee, c)), serviceFee: toDto(money(o.service_fee, c)),
    discount: toDto(money(o.discount, c)), total: toDto(money(o.total, c)),
    customerNote: o.customer_note, cancelReason: o.cancel_reason, placedAt: o.placed_at, acceptedAt: o.accepted_at,
    delivery: o.delivery_ref ? { reference: o.delivery_ref, status: o.delivery_status! } : null,
    payments: money_.payments, refunds: money_.refunds, tickets,
    timeline: [
      ...history.map((h) => ({ at: h.at, what: `Order: ${h.to_status.replaceAll("_", " ")}`, by: who(h.actor_type, h.name), reason: h.reason })),
      ...money_.timeline,
      ...audit,
    ].sort(byTime),
    contactsShown,
  };
}

export type OpsDeliveryDetail = {
  reference: string;
  status: string;
  city: string;
  from: string;
  personal: boolean;
  orderReference: string | null;
  requestReference: string | null;
  customer: { name: string | null; phone: string | null } | null;
  rider: { name: string; phone: string | null } | null;
  stops: { kind: "pickup" | "dropoff"; address: string; contact: string; phone: string | null; instructions: string | null; arrivedAt: Date | null; completedAt: Date | null }[];
  size: string;
  fee: MoneyDto;
  payer: string;
  createdAt: Date;
  deliveredAt: Date | null;
  proof: { method: string; recipientName: string | null; capturedAt: Date; hasPhoto: boolean } | null;
  offers: { rider: string; status: string; offeredAt: Date; reason: string | null }[];
  calls: number;
  chatMessages: number;
  payments: OpsPayment[];
  refunds: OpsRefund[];
  tickets: OpsTicket[];
  timeline: TimelineEntry[];
  contactsShown: boolean;
  /** Whether this staff member may open the chat (support.view). */
  canReadChat: boolean;
};

async function loadDelivery(reference: string) {
  const ref = reference.trim().toUpperCase();
  const [d] = await db()<{ id: string; city_id: string }[]>`
    select d.id, d.city_id from logistics.deliveries d
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    where d.reference = ${ref} or r.reference = ${ref}
    order by d.created_at desc limit 1`;
  if (!d) throw NotFoundError("delivery");
  return d;
}

/** Everything about one delivery (or personal send), for admins with deliveries.view in its city. */
export async function getDeliveryForOps(actor: Actor, reference: string): Promise<OpsDeliveryDetail> {
  const { id, city_id } = await loadDelivery(reference);
  authorize(actor, "deliveries.view", { cityId: city_id });
  const contactsShown = decide(actor, "deliveries.view_recipient_contact", { cityId: city_id }).allowed;
  const canReadChat = decide(actor, "support.view", { cityId: city_id }).allowed;
  const sql = db();
  const [d] = await sql<{
    reference: string; status: string; city: string; shop: string; personal: boolean; order_ref: string | null; request_ref: string | null;
    customer: string | null; customer_phone: string | null; rider: string | null; rider_phone: string | null;
    size: string; fee: bigint; currency: string; payer: string; created_at: Date; delivered_at: Date | null;
    proof_method: string | null; proof_name: string | null; proof_at: Date | null; proof_photo: boolean | null;
    calls: number; chat: number;
  }[]>`
    select d.reference, d.status, c.name as city, org.display_name as shop, org.slug = 'personal-sends' as personal,
           o.reference as order_ref, r.reference as request_ref,
           coalesce(su.display_name, ou.display_name) as customer, coalesce(su.phone_e164, ou.phone_e164) as customer_phone,
           du.display_name as rider, du.phone_e164 as rider_phone,
           d.size_class as size, d.fee_minor as fee, d.currency, d.payer, d.created_at, d.delivered_at,
           p.method as proof_method, p.recipient_name as proof_name, p.captured_at as proof_at, (p.photo_path is not null) as proof_photo,
           (select count(*)::int from logistics.delivery_voice_calls v where v.delivery_id = d.id) as calls,
           (select count(*)::int from logistics.delivery_chat_messages m where m.delivery_id = d.id) as chat
    from logistics.deliveries d
    join org.organizations org on org.id = d.organization_id
    join geo.cities c on c.id = d.city_id
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    left join identity.customers sc on sc.id = r.sender_customer_id
    left join identity.users su on su.id = sc.user_id
    left join commerce.fulfillments f on f.id = d.fulfillment_id
    left join commerce.orders o on o.id = f.order_id
    left join identity.customers oc on oc.id = o.customer_id
    left join identity.users ou on ou.id = oc.user_id
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users du on du.id = dr.user_id
    left join logistics.proof_of_delivery p on p.delivery_id = d.id
    where d.id = ${id}`;
  const [stops, history, offers, events, money_, audit, tickets] = await Promise.all([
    sql<{ kind: "pickup" | "dropoff"; line1: string; area: string | null; landmark: string | null; contact_name: string; contact_phone: string; instructions: string | null; arrived_at: Date | null; completed_at: Date | null }[]>`
      select kind, line1, area, landmark, contact_name, contact_phone_e164 as contact_phone, instructions, arrived_at, completed_at
      from logistics.delivery_stops where delivery_id = ${id} order by kind = 'dropoff', sequence`,
    sql<{ at: Date; to_status: string; actor_type: string; name: string | null; reason: string | null }[]>`
      select h.occurred_at as at, h.to_status, h.actor_type, u.display_name as name, h.reason
      from logistics.delivery_status_history h left join identity.users u on u.id = h.actor_id where h.delivery_id = ${id}`,
    sql<{ rider: string; status: string; offered_at: Date; reason: string | null }[]>`
      select u.display_name as rider, a.status, a.offered_at, a.release_reason as reason
      from logistics.delivery_assignments a join fleet.drivers dr on dr.id = a.driver_id join identity.users u on u.id = dr.user_id
      where a.delivery_id = ${id} order by a.offered_at`,
    sql<{ at: Date; kind: string; actor_type: string; name: string | null; detail: string | null }[]>`
      select e.occurred_at as at, e.kind, e.actor_type, u.display_name as name, e.detail
      from logistics.delivery_events e left join identity.users u on u.id = e.actor_id where e.delivery_id = ${id}`,
    paymentsAndRefunds({ deliveryId: id }),
    auditEntries("delivery", id),
    ticketsFor({ deliveryId: id }),
  ]);
  return {
    reference: d!.reference, status: d!.status, city: d!.city, from: d!.personal ? "Personal send" : d!.shop, personal: d!.personal,
    orderReference: d!.order_ref, requestReference: d!.request_ref,
    customer: d!.customer ? { name: d!.customer, phone: contactsShown ? d!.customer_phone : null } : null,
    rider: d!.rider ? { name: d!.rider, phone: contactsShown ? d!.rider_phone : null } : null,
    stops: stops.map((s) => ({
      kind: s.kind, address: [s.line1, s.area, s.landmark].filter(Boolean).join(", "), contact: s.contact_name,
      phone: contactsShown ? s.contact_phone : null, instructions: s.instructions, arrivedAt: s.arrived_at, completedAt: s.completed_at,
    })),
    size: d!.size, fee: toDto(money(d!.fee, d!.currency as CurrencyCode)), payer: d!.payer, createdAt: d!.created_at, deliveredAt: d!.delivered_at,
    proof: d!.proof_method ? { method: d!.proof_method, recipientName: d!.proof_name, capturedAt: d!.proof_at!, hasPhoto: d!.proof_photo === true } : null,
    offers: offers.map((a) => ({ rider: a.rider, status: a.status, offeredAt: a.offered_at, reason: a.reason })),
    calls: d!.calls, chatMessages: d!.chat,
    payments: money_.payments, refunds: money_.refunds, tickets,
    timeline: [
      ...history.map((h) => ({ at: h.at, what: `Delivery: ${h.to_status.replaceAll("_", " ")}`, by: who(h.actor_type, h.name), reason: h.reason })),
      ...events.map((e) => ({ at: e.at, what: e.kind.replaceAll("_", " "), by: who(e.actor_type, e.name), reason: e.detail })),
      ...money_.timeline,
      ...audit,
    ].sort(byTime),
    contactsShown,
    canReadChat,
  };
}

export type OpsChatMessage = { at: Date; from: string; role: "rider" | "customer" | "business" | "other"; body: string };

/**
 * The rider–customer chat for one delivery. Needs support.view in its city;
 * every opening is recorded in the audit log because it is private conversation.
 */
export async function readDeliveryChatForOps(actor: Actor, reference: string, reason: string, requestId: string): Promise<OpsChatMessage[]> {
  const { id, city_id } = await loadDelivery(reference);
  authorize(actor, "support.view", { cityId: city_id });
  const why = reason.trim().slice(0, 300);
  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const rows = await tx<{ at: Date; name: string; is_rider: boolean; is_member: boolean; body: string }[]>`
      select m.created_at as at, u.display_name as name,
             exists (select 1 from fleet.drivers dr where dr.user_id = m.sender_user_id) as is_rider,
             exists (select 1 from org.organization_members om join logistics.deliveries d on d.organization_id = om.organization_id
                     where om.user_id = m.sender_user_id and d.id = m.delivery_id) as is_member,
             m.body
      from logistics.delivery_chat_messages m join identity.users u on u.id = m.sender_user_id
      where m.delivery_id = ${id} order by m.created_at`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: null, action: "delivery.chat_viewed", resourceType: "delivery", resourceId: id, reason: why || null, after: { messages: rows.length } });
    return rows.map((r) => ({ at: r.at, from: r.name, role: r.is_rider ? "rider" : r.is_member ? "business" : "customer", body: r.body }));
  });
}
