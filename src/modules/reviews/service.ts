import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";

/**
 * Star ratings (1 to 5, with an optional comment). After a shop order is
 * delivered, the customer can rate the shop and the rider, once each, within
 * RATE_WITHIN_DAYS. Averages count published reviews only; QuickReach staff
 * can hide abusive ones.
 *
 * Every read here is one small query, and nothing here opens a second
 * connection inside a transaction.
 */
export const RATE_WITHIN_DAYS = 14;

export type RatingSummary = { average: number | null; count: number };
export type ShopReview = { rating: number; comment: string | null; author: string; at: Date };
export type OrderRatingState = {
  /** The order was delivered recently enough to rate. */
  canRate: boolean;
  shop: number | null;
  rider: number | null;
  /** The rider's first name, when the order had one. */
  riderName: string | null;
};
export type StaffReview = {
  id: string;
  rating: number;
  comment: string | null;
  about: string;
  target: "shop" | "rider";
  author: string;
  at: Date;
  hidden: boolean;
};

function requireCustomer(actor: Actor): string {
  if (!actor.customerId) throw ForbiddenError("review.not_customer");
  return actor.customerId;
}

const cleanComment = (comment: string | null): string | null => {
  const text = (comment ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  return text === "" ? null : text;
};

function checkStars(value: number | null, what: string): void {
  if (value !== null && !(Number.isInteger(value) && value >= 1 && value <= 5)) {
    throw ValidationError("review.rating_invalid", `Choose 1 to 5 stars for ${what}.`, [{ field: what, issue: "1 to 5." }]);
  }
}

type OrderFacts = { order_id: string; organization_id: string; delivery_id: string | null; driver_id: string | null; rider: string | null; rateable: boolean };

/** The customer's order with what's needed to rate it. */
async function orderFacts(sql: ReturnType<typeof db>, customerId: string, reference: string): Promise<OrderFacts | null> {
  const [row] = await sql<OrderFacts[]>`
    select o.id as order_id, o.organization_id, d.id as delivery_id, d.assigned_driver_id as driver_id,
           split_part(u.display_name, ' ', 1) as rider,
           (d.status = 'delivered' and d.delivered_at > now() - make_interval(days => ${RATE_WITHIN_DAYS})) as rateable
    from commerce.orders o
    left join lateral (select d.* from commerce.fulfillments f join logistics.deliveries d on d.fulfillment_id = f.id
                       where f.order_id = o.id order by d.created_at desc limit 1) d on true
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users u on u.id = dr.user_id
    where o.reference = ${reference} and o.customer_id = ${customerId}`;
  return row ? { ...row, rateable: Boolean(row.rateable) } : null;
}

/** What the customer has rated on this order, and whether they still can. */
export async function orderRatingState(actor: Actor, reference: string): Promise<OrderRatingState> {
  authorize(actor, "customer.orders.view");
  const customerId = requireCustomer(actor);
  const sql = db();
  const facts = await orderFacts(sql, customerId, reference);
  if (!facts) throw NotFoundError("order");
  const mine = await sql<{ target: string; rating: number }[]>`
    select target, rating from engagement.reviews where author_customer_id = ${customerId} and order_id = ${facts.order_id}`;
  return {
    canRate: facts.rateable,
    shop: mine.find((r) => r.target === "vendor")?.rating ?? null,
    rider: mine.find((r) => r.target === "driver")?.rating ?? null,
    riderName: facts.driver_id ? facts.rider : null,
  };
}

/** Rate the shop and/or the rider of a delivered order. A second rating of the same thing is ignored. */
export async function rateOrder(
  actor: Actor,
  reference: string,
  input: { shop: number | null; rider: number | null; comment: string | null },
  requestId: string,
): Promise<void> {
  authorize(actor, "customer.orders.view");
  const customerId = requireCustomer(actor);
  checkStars(input.shop, "the shop");
  checkStars(input.rider, "the rider");
  if (input.shop === null && input.rider === null) throw ValidationError("review.empty", "Tap the stars to give a rating.");
  const comment = cleanComment(input.comment);
  const facts = await orderFacts(db(), customerId, reference);
  if (!facts) throw NotFoundError("order");
  if (!facts.rateable) throw ValidationError("review.not_yet", `You can rate an order once it's delivered, for up to ${RATE_WITHIN_DAYS} days.`);
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    if (input.shop !== null) {
      await tx`
        insert into engagement.reviews (organization_id, order_id, author_customer_id, target, rating, comment)
        values (${facts.organization_id}, ${facts.order_id}, ${customerId}, 'vendor', ${input.shop}, ${comment})
        on conflict do nothing`;
    }
    if (input.rider !== null && facts.driver_id && facts.delivery_id) {
      await tx`
        insert into engagement.reviews (organization_id, order_id, delivery_id, author_customer_id, target, driver_id, rating)
        values (${facts.organization_id}, ${facts.order_id}, ${facts.delivery_id}, ${customerId}, 'driver', ${facts.driver_id}, ${input.rider})
        on conflict do nothing`;
    }
  });
}

/** Average stars and how many ratings, for each of these shops (one query). */
export async function shopRatings(organizationIds: string[]): Promise<Map<string, RatingSummary>> {
  const map = new Map<string, RatingSummary>();
  if (organizationIds.length === 0) return map;
  const rows = await db()<{ organization_id: string; average: number; count: number }[]>`
    select organization_id, round(avg(rating)::numeric, 1)::float8 as average, count(*)::int as count
    from engagement.reviews
    where organization_id = any(${organizationIds}::uuid[]) and target = 'vendor' and status = 'published'
    group by organization_id`;
  for (const r of rows) map.set(r.organization_id, { average: r.average, count: r.count });
  return map;
}

/** The shop's latest ratings, newest first, with the author's first name only. */
export async function shopReviews(organizationId: string, limit = 5): Promise<ShopReview[]> {
  const rows = await db()<{ rating: number; comment: string | null; author: string; at: Date }[]>`
    select r.rating, r.comment, split_part(u.display_name, ' ', 1) as author, r.created_at as at
    from engagement.reviews r
    join identity.customers c on c.id = r.author_customer_id
    join identity.users u on u.id = c.user_id
    where r.organization_id = ${organizationId} and r.target = 'vendor' and r.status = 'published'
    order by r.created_at desc limit ${Math.min(Math.max(limit, 1), 20)}`;
  return [...rows];
}

/** For QuickReach staff: recent reviews, low ones (1 or 2 stars), or hidden ones. */
export async function listReviewsForStaff(actor: Actor, view: "recent" | "low" | "hidden"): Promise<StaffReview[]> {
  authorize(actor, "reviews.moderate");
  const sql = db();
  const rows = await sql<{ id: string; rating: number; comment: string | null; target: string; shop: string; rider: string | null; author: string; at: Date; status: string }[]>`
    select r.id, r.rating, r.comment, r.target, o.display_name as shop, ru.display_name as rider,
           coalesce(au.display_name, 'A customer') as author, r.created_at as at, r.status
    from engagement.reviews r
    join org.organizations o on o.id = r.organization_id
    left join fleet.drivers dr on dr.id = r.driver_id
    left join identity.users ru on ru.id = dr.user_id
    left join identity.customers c on c.id = r.author_customer_id
    left join identity.users au on au.id = c.user_id
    where ${view === "hidden" ? sql`r.status = 'hidden'` : view === "low" ? sql`r.status = 'published' and r.rating <= 2` : sql`r.status = 'published'`}
    order by r.created_at desc limit 100`;
  return rows.map((r) => ({
    id: r.id,
    rating: r.rating,
    comment: r.comment,
    target: r.target === "driver" ? "rider" : "shop",
    about: r.target === "driver" ? `Rider ${r.rider ?? ""}`.trim() : r.shop,
    author: r.author,
    at: r.at,
    hidden: r.status === "hidden",
  }));
}

/** Hide an abusive review (it stops counting), or show it again. */
export async function setReviewHidden(actor: Actor, reviewId: string, hidden: boolean, requestId: string): Promise<void> {
  authorize(actor, "reviews.moderate");
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [r] = await tx<{ organization_id: string }[]>`
      update engagement.reviews set status = ${hidden ? "hidden" : "published"} where id = ${reviewId} returning organization_id`;
    if (!r) throw NotFoundError("review");
    await recordAudit(tx, { actorId: actor.userId, organizationId: r.organization_id, action: hidden ? "review.hidden" : "review.shown", resourceType: "review", resourceId: reviewId });
  });
}
