import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db } from "@/platform/db";
import { ForbiddenError } from "@/platform/errors";

export type RiderReview = {
  rating: number;
  comment: string | null;
  at: Date;
};

export type RiderReviewSummary = {
  average: number | null;
  count: number;
  reviews: RiderReview[];
};

/** Reviews visible to the signed-in rider. Customer identities are never exposed. */
export async function getMyRiderReviews(actor: Actor): Promise<RiderReviewSummary> {
  authorize(actor, "driver.jobs.view");
  if (!actor.driverId) throw ForbiddenError("review.not_rider");

  const sql = db();
  const [summary, reviews] = await Promise.all([
    sql<{ average: number | null; count: number }[]> `
      select round(avg(rating)::numeric, 1)::float8 as average, count(*)::int as count
      from engagement.reviews
      where driver_id = ${actor.driverId}
        and target = 'driver'
        and status = 'published'
    `,
    sql<RiderReview[]> `
      select rating, comment, created_at as at
      from engagement.reviews
      where driver_id = ${actor.driverId}
        and target = 'driver'
        and status = 'published'
      order by created_at desc
      limit 50
    `,
  ]);

  return {
    average: summary[0]?.average ?? null,
    count: summary[0]?.count ?? 0,
    reviews,
  };
}
