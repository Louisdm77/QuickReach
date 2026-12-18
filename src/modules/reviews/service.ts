import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { queuePush } from "@/modules/notifications/server";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";

const RATE_WITHIN_DAYS = 14;
const COMMENT_LIMIT = 500;

export type OrderRatingState = {
  shopRating: number | null;
  riderRating: number | null;
  canRate: boolean;
  riderName: string | null;
};

export type ShopReview = {
  rating: number;
  comment: string | null;
  author: string;
  at: Date;
};

export type ShopRatingSummary = {
  average: number | null;
  count: number;
  reviews: ShopReview[];
};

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

function validateRating(value: number | null, field: string): void {
  if (value === null) return;
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    throw ValidationError("review.invalid_rating", "Choose between 1 and 5 stars.", [{ field, issue: "Choose 1 to 5 stars." }]);
  }
}

function cleanComment(value: string | null): string | null {
  const comment = (value ?? "").replace(/\s+/g, " ").trim();
  if (comment.length > COMMENT_LIMIT) {
    throw ValidationError("review.comment_too_long", "Please keep your review under 500 characters.", [{ field: "comment", issue: "Too long." }]);
  }
  return comment || null;
}


async function notifyRiderOfRating(tx: Tx, deliveryId: string, organizationId: string, driverId: string, rating: number): Promise<void> {
  const [rider] = await tx<{ user_id: string }[]>`
    select user_id from fleet.drivers where id = ${driverId}
  `;
  if (!rider) return;
  const sourceEventId = await emitEvent(tx, {
    type: "review.rider_rated",
    aggregateType: "delivery",
    aggregateId: deliveryId,
    organizationId,
    payload: { rating },
  });
  await queuePush(tx, {
    userIds: [rider.user_id],
    template: "review.rider_rated",
    sourceEventId,
    organizationId,
    message: {
      title: "You received a new rating",
      body: `A customer rated your delivery ${rating} out of 5 stars. Open Dehlivar to see your rating.`,
      url: "/rider",
    },
  });
}

function withinReviewWindow(deliveredAt: Date | null): boolean {
  return deliveredAt !== null && Date.now() - deliveredAt.getTime() <= RATE_WITHIN_DAYS * 24 * 60 * 60 * 1000;
}

/** One bounded query for the current customer's rating state on one order. */
export async function orderRatingState(actor: Actor, reference: string): Promise<OrderRatingState> {
  authorize(actor, "customer.orders.view");
  if (!actor.customerId) throw ForbiddenError("review.not_customer");

  const [row] = await db()<{
    delivered_at: Date | null;
    rider_name: string | null;
    shop_rating: number | null;
    rider_rating: number | null;
  }[]> `
    select d.delivered_at,
           split_part(u.display_name, ' ', 1) as rider_name,
           sr.rating as shop_rating,
           rr.rating as rider_rating
    from commerce.orders o
    left join lateral (
      select d.id, d.assigned_driver_id, d.delivered_at
      from commerce.fulfillments f
      join logistics.deliveries d on d.fulfillment_id = f.id
      where f.order_id = o.id and d.status = 'delivered'
      order by d.delivered_at desc nulls last
      limit 1
    ) d on true
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users u on u.id = dr.user_id
    left join engagement.reviews sr
      on sr.order_id = o.id and sr.author_customer_id = ${actor.customerId} and sr.target = 'vendor'
    left join engagement.reviews rr
      on rr.delivery_id = d.id and rr.author_customer_id = ${actor.customerId} and rr.target = 'driver'
    where o.reference = ${reference} and o.customer_id = ${actor.customerId}
    limit 1
  `;
  if (!row) throw NotFoundError("order");

  return {
    shopRating: row.shop_rating,
    riderRating: row.rider_rating,
    canRate: withinReviewWindow(row.delivered_at),
    riderName: row.rider_name,
  };
}

/** Save the customer's shop and/or rider rating once, within 14 days of delivery. */
export async function rateOrder(
  actor: Actor,
  reference: string,
  input: { shopRating: number | null; riderRating: number | null; comment: string | null },
  requestId: string,
): Promise<void> {
  authorize(actor, "customer.orders.view");
  if (!actor.customerId) throw ForbiddenError("review.not_customer");
  validateRating(input.shopRating, "shopRating");
  validateRating(input.riderRating, "riderRating");
  if (input.shopRating === null && input.riderRating === null) {
    throw ValidationError("review.empty", "Tap at least one star rating before sending.");
  }
  const comment = cleanComment(input.comment);
  const customerId = actor.customerId;

  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [order] = await tx<{
      id: string;
      organization_id: string;
      delivery_id: string | null;
      driver_id: string | null;
      delivered_at: Date | null;
    }[]> `
      select o.id, o.organization_id, d.id as delivery_id,
             d.assigned_driver_id as driver_id, d.delivered_at
      from commerce.orders o
      left join lateral (
        select d.id, d.assigned_driver_id, d.delivered_at
        from commerce.fulfillments f
        join logistics.deliveries d on d.fulfillment_id = f.id
        where f.order_id = o.id and d.status = 'delivered'
        order by d.delivered_at desc nulls last
        limit 1
      ) d on true
      where o.reference = ${reference} and o.customer_id = ${customerId}
      for update of o
    `;
    if (!order) throw NotFoundError("order");
    if (!withinReviewWindow(order.delivered_at)) {
      throw ConflictError("review.not_rateable", "You can rate an order within 14 days after it is delivered.");
    }
    if (input.riderRating !== null && (!order.delivery_id || !order.driver_id)) {
      throw ConflictError("review.no_rider", "There is no delivered rider to rate for this order.");
    }

    const inserted = await tx<{ target: string }[]> `
      insert into engagement.reviews
        (organization_id, order_id, delivery_id, author_customer_id, target, driver_id, rating, comment)
      select ${order.organization_id}, v.order_id, v.delivery_id, ${customerId},
             v.target, v.driver_id, v.rating, ${comment}
      from (values
        ('vendor'::text, ${input.shopRating}::smallint, ${order.id}::uuid, null::uuid, null::uuid),
        ('driver'::text, ${input.riderRating}::smallint, null::uuid, ${order.delivery_id}::uuid, ${order.driver_id}::uuid)
      ) as v(target, rating, order_id, delivery_id, driver_id)
      where v.rating is not null
      on conflict on constraint reviews_one_per_target do nothing
      returning target
    `;
    if (input.riderRating !== null && inserted.some((review) => review.target === "driver") && order.delivery_id && order.driver_id) {
      await notifyRiderOfRating(tx, order.delivery_id, order.organization_id, order.driver_id, input.riderRating);
    }
  });
}

/** Rating state for a sender's completed personal delivery. */
export type SendRatingState = {
  riderRating: number | null;
  canRate: boolean;
  riderName: string | null;
};

/** A sender can rate only the rider assigned to their own completed Send delivery. */
export async function sendRatingState(actor: Actor, reference: string): Promise<SendRatingState> {
  authorize(actor, "customer.deliveries.track");
  if (!actor.customerId) throw ForbiddenError("review.not_customer");

  const [row] = await db()<{
    delivered_at: Date | null;
    rider_name: string | null;
    rider_rating: number | null;
  }[]> `
    select d.delivered_at,
           split_part(u.display_name, ' ', 1) as rider_name,
           rr.rating as rider_rating
    from logistics.deliveries d
    join logistics.delivery_requests r on r.id = d.delivery_request_id
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users u on u.id = dr.user_id
    left join engagement.reviews rr
      on rr.delivery_id = d.id
     and rr.author_customer_id = ${actor.customerId}
     and rr.target = 'driver'
    where d.reference = ${reference}
      and r.sender_customer_id = ${actor.customerId}
    limit 1
  `;
  if (!row) throw NotFoundError("delivery");

  return {
    riderRating: row.rider_rating,
    canRate: withinReviewWindow(row.delivered_at),
    riderName: row.rider_name,
  };
}

/** Save a sender's rider rating once, within 14 days after a personal delivery. */
export async function rateSend(
  actor: Actor,
  reference: string,
  input: { riderRating: number | null; comment: string | null },
  requestId: string,
): Promise<void> {
  authorize(actor, "customer.deliveries.track");
  if (!actor.customerId) throw ForbiddenError("review.not_customer");
  validateRating(input.riderRating, "riderRating");
  if (input.riderRating === null) {
    throw ValidationError("review.empty", "Tap the stars to rate your rider before sending.");
  }
  const rating = input.riderRating;
  const comment = cleanComment(input.comment);
  const customerId = actor.customerId;

  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [delivery] = await tx<{
      id: string;
      organization_id: string;
      driver_id: string | null;
      delivered_at: Date | null;
    }[]> `
      select d.id, d.organization_id, d.assigned_driver_id as driver_id, d.delivered_at
      from logistics.deliveries d
      join logistics.delivery_requests r on r.id = d.delivery_request_id
      where d.reference = ${reference}
        and r.sender_customer_id = ${customerId}
        and d.status = 'delivered'
      for update of d
    `;
    if (!delivery) throw NotFoundError("delivered delivery");
    if (!withinReviewWindow(delivery.delivered_at)) {
      throw ConflictError("review.not_rateable", "You can rate a delivery within 14 days after it is delivered.");
    }
    if (!delivery.driver_id) {
      throw ConflictError("review.no_rider", "There is no delivered rider to rate for this delivery.");
    }

    const inserted = await tx<{ target: string }[]> `
      insert into engagement.reviews
        (organization_id, delivery_id, author_customer_id, target, driver_id, rating, comment)
      values
        (${delivery.organization_id}, ${delivery.id}, ${customerId}, 'driver', ${delivery.driver_id}, ${rating}, ${comment})
      on conflict on constraint reviews_one_per_target do nothing
      returning target
    `;
    if (inserted.length > 0) {
      await notifyRiderOfRating(tx, delivery.id, delivery.organization_id, delivery.driver_id, rating);
    }
  });
}

/** Shop averages for a list of shop ids, fetched in one query. */
export async function shopRatingSummaries(organizationIds: string[]): Promise<Map<string, { average: number | null; count: number }>> {
  const result = new Map<string, { average: number | null; count: number }>();
  if (organizationIds.length === 0) return result;
  const rows = await db()<{
    organization_id: string;
    average: number;
    count: number;
  }[]> `
    select organization_id, round(avg(rating)::numeric, 1)::float8 as average, count(*)::int as count
    from engagement.reviews
    where organization_id = any(${organizationIds}::uuid[])
      and target = 'vendor' and status = 'published'
    group by organization_id
  `;
  for (const row of rows) result.set(row.organization_id, { average: row.average, count: row.count });
  return result;
}

/** Shop average and latest comments, returned by one bounded query. */
export async function shopReviewSummary(organizationId: string, limit = 5): Promise<ShopRatingSummary> {
  const rows = await db()<{
    rating: number;
    comment: string | null;
    author: string | null;
    at: Date;
    average: number;
    count: number;
  }[]> `
    select r.rating, r.comment,
           coalesce(nullif(split_part(u.display_name, ' ', 1), ''), 'A customer') as author,
           r.created_at as at,
           round(avg(r.rating) over ()::numeric, 1)::float8 as average,
           count(*) over ()::int as count
    from engagement.reviews r
    left join identity.customers c on c.id = r.author_customer_id
    left join identity.users u on u.id = c.user_id
    where r.organization_id = ${organizationId}
      and r.target = 'vendor' and r.status = 'published'
    order by r.created_at desc
    limit ${Math.max(1, Math.min(limit, 10))}
  `;
  return {
    average: rows[0]?.average ?? null,
    count: rows[0]?.count ?? 0,
    reviews: rows.map((row) => ({ rating: row.rating, comment: row.comment, author: row.author ?? "A customer", at: row.at })),
  };
}

/** Staff review queue; the selected filter is applied in SQL and the result is capped. */
export async function listReviewsForStaff(actor: Actor, filter: "recent" | "low" | "hidden"): Promise<AdminReview[]> {
  authorize(actor, "reviews.moderate");
  const sql = db();
  const condition =
    filter === "low" ? sql`r.status = 'published' and r.rating <= 2` :
    filter === "hidden" ? sql`r.status = 'hidden'` :
    sql`true`;
  return sql<AdminReview[]> `
    select r.id, r.target,
           case when r.target = 'vendor' then o.display_name else coalesce(du.display_name, 'Rider') end as about,
           r.rating, r.comment,
           coalesce(cu.display_name, ao.display_name, 'A customer') as author,
           r.status, r.created_at as at
    from engagement.reviews r
    join org.organizations o on o.id = r.organization_id
    left join fleet.drivers dr on dr.id = r.driver_id
    left join identity.users du on du.id = dr.user_id
    left join identity.customers c on c.id = r.author_customer_id
    left join identity.users cu on cu.id = c.user_id
    left join org.organizations ao on ao.id = r.author_organization_id
    where ${condition}
    order by r.created_at desc
    limit 100
  `;
}

/** Hide or restore a review, with a reason. Hidden reviews no longer count in shop or rider ratings. */
export async function setReviewHidden(actor: Actor, reviewId: string, hidden: boolean, requestId: string, reasonInput = ""): Promise<void> {
  authorize(actor, "reviews.moderate");
  const reason = reasonInput.trim();
  if (reason.length < 5 || reason.length > 300) throw ValidationError("review.reason_required", "Give a short reason (5 to 300 characters).", [{ field: "reason", issue: "Required." }]);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx: Tx) => {
    const [review] = await tx<{ organization_id: string; status: string }[]> `
      select organization_id, status
      from engagement.reviews
      where id = ${reviewId}
      for update
    `;
    if (!review) throw NotFoundError("review");
    const status = hidden ? "hidden" : "published";
    if (review.status === status) return;
    await tx`update engagement.reviews set status = ${status} where id = ${reviewId}`;
    await recordAudit(tx, {
      actorId: actor.userId,
      organizationId: review.organization_id,
      action: hidden ? "review.hidden" : "review.restored",
      resourceType: "review",
      resourceId: reviewId,
      reason,
    });
  });
}
