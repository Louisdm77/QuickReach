import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getMyRiderReviews } from "@/modules/reviews/server";
import { getActor, requireSession } from "@/modules/identity/server";
import { Card } from "@/ui";
import { Stars } from "../../_components/stars";
import { PageTitle } from "../../_components/app-shell";

export const metadata: Metadata = { title: "Your reviews" };

const date = new Intl.DateTimeFormat("en-NG", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Lagos",
});

/** Private review history for the signed-in rider. */
export default async function RiderReviewsPage() {
  await requireSession("/rider/reviews");
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");

  const summary = await getMyRiderReviews(actor);

  return (
    <>
      <PageTitle back={{ href: "/account", label: "Account" }}>Your reviews</PageTitle>
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-extrabold">Your reviews</h1>
        <p className="text-sm text-fg-muted">See the feedback customers have left about your deliveries.</p>
      </header>

      <Card className="flex flex-col gap-2">
        <p className="text-sm text-fg-muted">Your overall rating</p>
        <div className="flex items-center gap-3">
          <span className="font-display text-4xl font-extrabold tabular-nums">
            {summary.average === null ? "—" : summary.average.toFixed(1)}
          </span>
          <div className="flex flex-col gap-1">
            {summary.average !== null && <Stars rating={summary.average} size="text-lg" />}
            <span className="text-sm text-fg-muted">
              {summary.count} {summary.count === 1 ? "review" : "reviews"}
            </span>
          </div>
        </div>
      </Card>

      <section className="flex flex-col gap-3" aria-labelledby="review-list-heading">
        <h2 id="review-list-heading" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">
          Customer feedback
        </h2>
        {summary.reviews.length === 0 ? (
          <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-6 text-center text-sm text-fg-muted">
            You haven&apos;t received any reviews yet. Customer feedback will appear here after a delivery is rated.
          </p>
        ) : (
          <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
            {summary.reviews.map((review, index) => (
              <li key={`${review.at.toISOString()}-${index}`} className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
                <div className="flex items-center justify-between gap-3">
                  <Stars rating={review.rating} size="text-lg" />
                  <time className="text-xs text-fg-muted">{date.format(review.at)}</time>
                </div>
                <p className="text-sm">{review.comment ?? "No written comment was left."}</p>
                <p className="text-xs text-fg-muted">Customer review · identity kept private</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      {summary.count > summary.reviews.length && (
        <p className="text-xs text-fg-muted">Showing the 50 most recent reviews.</p>
      )}
    </>
  );
}
