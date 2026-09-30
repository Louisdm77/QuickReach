import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";

/**
 * Ratings and reviews.
 *
 * After a delivery, the customer rates the shop (shop orders) and the rider;
 * a business rates the rider on its own deliveries. One rating per thing per
 * author, within two weeks. Ratings are 1 to 5 stars with an optional comment.
 * QuickReach staff can hide a review (for example abuse); hidden reviews don't
 * count.
 */
const RATE_WITHIN_DAYS = 14;
const COMMENT_MAX = 500;

export type RatingSummary = { average: number | null; count: number };
export type ShopReview = { rating: number; comment: string | null; author: string; at: Date };
export type MyRatings = { shop: number | null; rider: number | null; canRate: boolean; riderName: string | null };

function checkRating(rating: number | null, field: string): void {
  if (rating === null) return;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw ValidationError("review.rating", "Choose from 1 to 5 stars.", [{ field, issue: "1 to 5." }]);
}

function cleanComment(raw: string | null | undefined): string | null {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.length > COMMENT_MAX) throw ValidationError("review.comment_long", `Keep it under ${COMMENT_MAX} characters.`, [{ field: "comment", issue: "Too long." }]);
  return text;
}

async function insertReview(
  tx: Tx,
  r: { organizationId: string; orderId: string | null; deliveryId: string | null; customerId: string | null; authorOrgId: string | null; target: "vendor" | "driver"; driverId: string | null; rating: number; comment: string | null },
): Promise<boolean> {
  const rows = await tx`
    insert into engagement.reviews (organization_id, order_id, delivery_id, author_customer_id, author_organization_id, target, driver_id, rating, comment)
    values (${r.organizationId}, ${r.orderId}, ${r.deliveryId}, ${r.customerId}, ${r.authorOrgId}, ${r.target}, ${r.driverId}, ${r.rating}, ${r.comment})
    on conflict on constraint reviews_one_per_target do nothing
    returning id`;
  return rows.length > 0;
}

// ------------------------------------------------------------- customers

type OrderForRating = { order_id: string; organization_id: string; delivery_id: string | null; driver_id: string | null; rider: string | null; done_at: Date | null; status: string };

async function customerOrder(sql: ReturnType<typeof db> | Tx, customerId: string, reference: string): Promise<OrderForRating> {
  const [o] = await sql<OrderForRating[]>`
    select o.id as order_id, o.organization_id, d.id as delivery_id, d.assigned_driver_id as driver_id,
           split_part(u.display_name, ' ', 1) as rider, d.delivered_at as done_at, o.status
    from commerce.orders o
    left join lateral (select d.* from commerce.fulfillments f join logistics.deliveries d on d.fulfillment_id = f.id
                       where f.order_id = o.id and d.status = 'delivered' order by d.created_at desc limit 1) d on true
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users u on u.id = dr.user_id
    where o.reference = ${reference} and o.customer_id = ${customerId}`;
  if (!o) throw NotFoundError("order");
  return o;
}

const recent = (at: Date | null) => at !== null && Date.now() - at.getTime() < RATE_WITHIN_DAYS * 24 * 60 * 60 * 1000;

/** What this customer already gave an order, and whether they can still rate it. */
export async function myOrderRatings(actor: Actor, reference: string): Promise<MyRatings> {
  authorize(actor, "customer.orders.view");
  if (!actor.customerId) throw ForbiddenError("review.not_customer");
  const sql = db();
  const o = await customerOrder(sql, actor.customerId, reference);
  const rows = await sql<{ target: string; rating: number }[]>`
    select target, rating from engagement.reviews where author_customer_id = ${actor.customerId} and order_id = ${o.order_id}`;
  return {
    shop: rows.find((r) => r.target === "vendor")?.rating ?? null,
    rider: rows.find((r) => r.target === "driver")?.rating ?? null,
    canRate: o.status === "fulfilled" && recent(o.done_at),
    riderName: o.rider,
  };
}

/** Rate a delivered shop order: the shop, and the rider who brought it. */
export async function rateOrder(
  actor: Actor,
  reference: string,
  input: { shopRating: number | null; riderRating: number | null; comment: string | null },
  requestId: string,
): Promise<void> {
  authorize(actor, "customer.orders.view");
  if (!actor.customerId) throw ForbiddenError("review.not_customer");
  checkRating(input.shopRating, "shopRating");
  checkRating(input.riderRating, "riderRating");
  if (input.shopRating === null && input.riderRating === null) throw ValidationError("review.empty", "Tap the stars to rate.", [{ field: "shopRating", issue: "Required." }]);
  const comment = cleanComment(input.comment);
  const customerId = actor.customerId;
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const o = await customerOrder(tx, customerId, reference);
    if (o.status !== "fulfilled") throw ConflictError("review.not_delivered", "You can rate it once it's delivered.");
    if (!recent(o.done_at)) throw ConflictError("review.too_late", `Ratings close ${RATE_WITHIN_DAYS} days after delivery.`);
    if (input.shopRating !== null) {
      await insertReview(tx, { organizationId: o.organization_id, orderId: o.order_id, deliveryId: null, customerId, authorOrgId: null, target: "vendor", driverId: null, rating: input.shopRating, comment });
    }
    if (input.riderRating !== null && o.driver_id) {
      await insertReview(tx, { organizationId: o.organization_id, orderId: o.order_id, deliveryId: o.delivery_id, customerId, authorOrgId: null, target: "driver", driverId: o.driver_id, rating: input.riderRating, comment: input.shopRating === null ? comment : null });
    }
    await emitEvent(tx, { type: "review.created", aggregateType: "order", aggregateId: o.order_id, organizationId: o.organization_id, payload: { reference } });
  });
}

type DeliveryForRating = { id: string; organization_id: string; driver_id: string | null; rider: string | null; status: string; done_at: Date | null };

async function loadDelivery(sql: ReturnType<typeof db> | Tx, where: { reference: string; senderCustomerId?: string; organizationId?: string }): Promise<DeliveryForRating> {
  const [d] = await sql<DeliveryForRating[]>`
    select d.id, d.organization_id, d.assigned_driver_id as driver_id, split_part(u.display_name, ' ', 1) as rider, d.status, d.delivered_at as done_at
    from logistics.deliveries d
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users u on u.id = dr.user_id
    where d.reference = ${where.reference}
      and ${where.senderCustomerId ? sql`r.sender_customer_id = ${where.senderCustomerId}` : sql`d.organization_id = ${where.organizationId ?? null}`}`;
  if (!d) throw NotFoundError("delivery");
  return d;
}

export type RiderRatingState = { rating: number | null; canRate: boolean; riderName: string | null };

async function riderRatingState(sql: ReturnType<typeof db>, d: DeliveryForRating, author: { customerId?: string; orgId?: string }): Promise<RiderRatingState> {
  const [row] = await sql<{ rating: number }[]>`
    select rating from engagement.reviews where delivery_id = ${d.id} and target = 'driver'
      and ${author.customerId ? sql`author_customer_id = ${author.customerId}` : sql`author_organization_id = ${author.orgId ?? null}`}`;
  return { rating: row?.rating ?? null, canRate: d.status === "delivered" && d.driver_id !== null && recent(d.done_at), riderName: d.rider };
}

export async function mySendRating(actor: Actor, reference: string): Promise<RiderRatingState> {
  authorize(actor, "customer.deliveries.track");
  if (!actor.customerId) throw ForbiddenError("review.not_customer");
  const sql = db();
  return riderRatingState(sql, await loadDelivery(sql, { reference, senderCustomerId: actor.customerId }), { customerId: actor.customerId });
}

/** A person who sent a package rates the rider. */
export async function rateSendRider(actor: Actor, reference: string, input: { rating: number | null; comment: string | null }, requestId: string): Promise<void> {
  authorize(actor, "customer.deliveries.track");
  if (!actor.customerId) throw ForbiddenError("review.not_customer");
  const customerId = actor.customerId;
  await rateRider(actor.userId, requestId, input, (tx) => loadDelivery(tx, { reference, senderCustomerId: customerId }), { customerId, orgId: null });
}

// ------------------------------------------------------------- businesses

export async function businessRiderRating(actor: Actor, organizationId: string, reference: string): Promise<RiderRatingState> {
  authorize(actor, "deliveries.view", { organizationId });
  const sql = db();
  return riderRatingState(sql, await loadDelivery(sql, { reference, organizationId }), { orgId: organizationId });
}

/** A business rates the rider on one of its own deliveries. */
export async function rateBusinessRider(actor: Actor, organizationId: string, reference: string, input: { rating: number | null; comment: string | null }, requestId: string): Promise<void> {
  authorize(actor, "deliveries.view", { organizationId });
  await rateRider(actor.userId, requestId, input, (tx) => loadDelivery(tx, { reference, organizationId }), { customerId: null, orgId: organizationId });
}

async function rateRider(
  userId: string,
  requestId: string,
  input: { rating: number | null; comment: string | null },
  load: (tx: Tx) => Promise<DeliveryForRating>,
  author: { customerId: string | null; orgId: string | null },
): Promise<void> {
  if (input.rating === null) throw ValidationError("review.empty", "Tap the stars to rate.", [{ field: "rating", issue: "Required." }]);
  checkRating(input.rating, "rating");
  const comment = cleanComment(input.comment);
  await withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    const d = await load(tx);
    if (d.status !== "delivered" || !d.driver_id) throw ConflictError("review.not_delivered", "You can rate the rider once it's delivered.");
    if (!recent(d.done_at)) throw ConflictError("review.too_late", `Ratings close ${RATE_WITHIN_DAYS} days after delivery.`);
    await insertReview(tx, { organizationId: d.organization_id, orderId: null, deliveryId: d.id, customerId: author.customerId, authorOrgId: author.orgId, target: "driver", driverId: d.driver_id, rating: input.rating!, comment });
    await emitEvent(tx, { type: "review.created", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { target: "driver" } });
  });
}

// ------------------------------------------------------------- summaries

/** Average stars and number of ratings for each shop (published reviews only). */
export async function shopRatings(organizationIds: string[]): Promise<Map<string, RatingSummary>> {
  const out = new Map<string, RatingSummary>();
  if (organizationIds.length === 0) return out;
  const rows = await db()<{ id: string; average: number; count: number }[]>`
    select organization_id as id, round(avg(rating)::numeric, 1)::float8 as average, count(*)::int as count
    from engagement.reviews where target = 'vendor' and status = 'published' and organization_id = any(${organizationIds}::uuid[])
    group by organization_id`;
  for (const r of rows) out.set(r.id, { average: r.average, count: r.count });
  return out;
}

/** The latest published reviews of a shop, with the writer's first name only. */
export async function listShopReviews(organizationId: string, limit = 10): Promise<ShopReview[]> {
  const rows = await db()<{ rating: number; comment: string | null; author: string | null; at: Date }[]>`
    select r.rating, r.comment, split_part(u.display_name, ' ', 1) as author, r.created_at as at
    from engagement.reviews r
    left join identity.customers c on c.id = r.author_customer_id
    left join identity.users u on u.id = c.user_id
    where r.organization_id = ${organizationId} and r.target = 'vendor' and r.status = 'published'
    order by r.created_at desc limit ${limit}`;
  return rows.map((r) => ({ rating: r.rating, comment: r.comment, author: r.author || "A customer", at: r.at }));
}

export async function riderRating(driverId: string): Promise<RatingSummary> {
  const [row] = await db()<{ average: number | null; count: number }[]>`
    select round(avg(rating)::numeric, 1)::float8 as average, count(*)::int as count
    from engagement.reviews where target = 'driver' and status = 'published' and driver_id = ${driverId}`;
  return { average: row?.average ?? null, count: row?.count ?? 0 };
}

/** A rider's own ratings: the average, and recent comments (who wrote them isn't shown). */
export async function myRiderRatings(actor: Actor): Promise<RatingSummary & { recent: { rating: number; comment: string | null; at: Date }[] }> {
  authorize(actor, "driver.jobs.view");
  if (!actor.driverId) throw ForbiddenError("rider.not_a_rider");
  const summary = await riderRating(actor.driverId);
  const recentRows = await db()<{ rating: number; comment: string | null; at: Date }[]>`
    select rating, comment, created_at as at from engagement.reviews
    where target = 'driver' and status = 'published' and driver_id = ${actor.driverId}
    order by created_at desc limit 10`;
  return { ...summary, recent: recentRows };
}

// ------------------------------------------------------------- staff

export type AdminReview = {
  id: string;
  target: "vendor" | "driver";
  about: string;
  rating: number;
  comment: string | null;
  author: string;
  status: "published" | "hidden";
  at: Date;
};

export async function listReviewsForStaff(actor: Actor, filter: "low" | "all" | "hidden"): Promise<AdminReview[]> {
  authorize(actor, "reviews.moderate");
  const sql = db();
  const rows = await sql<AdminReview[]>`
    select r.id, r.target,
           case when r.target = 'vendor' then o.display_name else du.display_name || ' (rider)' end as about,
           r.rating, r.comment, coalesce(cu.display_name, ao.display_name, 'Someone') as author, r.status, r.created_at as at
    from engagement.reviews r
    join org.organizations o on o.id = r.organization_id
    left join fleet.drivers dr on dr.id = r.driver_id
    left join identity.users du on du.id = dr.user_id
    left join identity.customers c on c.id = r.author_customer_id
    left join identity.users cu on cu.id = c.user_id
    left join org.organizations ao on ao.id = r.author_organization_id
    where ${filter === "low" ? sql`r.rating <= 2 and r.status = 'published'` : filter === "hidden" ? sql`r.status = 'hidden'` : sql`true`}
    order by r.created_at desc limit 100`;
  return [...rows];
}

export async function setReviewHidden(actor: Actor, reviewId: string, hidden: boolean, requestId: string): Promise<void> {
  authorize(actor, "reviews.moderate");
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [r] = await tx<{ organization_id: string; status: string }[]>`select organization_id, status from engagement.reviews where id = ${reviewId} for update`;
    if (!r) throw NotFoundError("review");
    const status = hidden ? "hidden" : "published";
    if (r.status === status) return;
    await tx`update engagement.reviews set status = ${status} where id = ${reviewId}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: r.organization_id, action: hidden ? "review.hidden" : "review.shown", resourceType: "review", resourceId: reviewId });
  });
}
