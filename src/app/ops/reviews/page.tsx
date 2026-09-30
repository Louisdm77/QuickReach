import type { Metadata } from "next";
import { getActor } from "@/modules/identity/server";
import { listReviewsForStaff } from "@/modules/reviews/server";
import { Alert, Card } from "@/ui";
import { ActionButton } from "../../_components/action-button";
import { Stars } from "../../_components/stars";
import { chooseTab, CountTabs } from "../_components/queue-tabs";
import { reviewVisibilityAction } from "../review-actions";

export const metadata: Metadata = { title: "Reviews" };

const DATE = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

/** Customer ratings of shops and riders. Staff can hide abusive ones (they stop counting). */
export default async function OpsReviewsPage({ searchParams }: PageProps<"/ops/reviews">) {
  const actor = await getActor();
  if (!actor) return null;
  const picked = (await searchParams).view;
  let lists;
  try {
    const [recent, low, hidden] = await Promise.all([listReviewsForStaff(actor, "recent"), listReviewsForStaff(actor, "low"), listReviewsForStaff(actor, "hidden")]);
    lists = { recent, low, hidden };
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include reviews.</Alert>;
  }
  const view = chooseTab(picked, { recent: lists.recent.length, low: lists.low.length, hidden: lists.hidden.length }, ["recent", "low", "hidden"] as const);
  const reviews = lists[view];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">Reviews</h1>
        <p className="text-sm text-fg-muted">Ratings customers gave shops and riders. Hide a review that is abusive or not about the order: it stops counting in the average.</p>
        <CountTabs
          base="/ops/reviews"
          current={view}
          tabs={[
            { key: "recent", label: "Recent", count: lists.recent.length },
            { key: "low", label: "1 or 2 stars", count: lists.low.length },
            { key: "hidden", label: "Hidden", count: lists.hidden.length },
          ]}
        />
      </div>

      {reviews.length === 0 ? (
        <p className="text-sm text-fg-muted">Nothing here.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {reviews.map((r) => (
            <li key={r.id}>
              <Card className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <Stars rating={r.rating} />
                    <span className="font-bold">{r.about}</span>
                    <span className="rounded-full bg-surface px-2 py-0.5 text-xs text-fg-muted">{r.target === "rider" ? "Rider" : "Shop"}</span>
                  </span>
                  <span className="text-xs text-fg-muted">
                    {r.author} · {DATE.format(r.at)}
                  </span>
                </div>
                {r.comment ? <p className="text-sm">{r.comment}</p> : <p className="text-sm text-fg-muted">No comment.</p>}
                <ActionButton
                  action={reviewVisibilityAction}
                  hidden={{ reviewId: r.id, hide: r.hidden ? "0" : "1" }}
                  label={r.hidden ? "Show it again" : "Hide this review"}
                  pendingLabel="Saving..."
                  variant="secondary"
                  fullWidth={false}
                />
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
