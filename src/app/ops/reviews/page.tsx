import type { Metadata, Route } from "next";
import Link from "next/link";
import { getActor } from "@/modules/identity/server";
import { listReviewsForStaff } from "@/modules/reviews/server";
import { Alert, Card } from "@/ui";
import { ActionButton } from "../../_components/action-button";
import { Stars } from "../../_components/stars";
import { fullestTab } from "../_components/queue-tabs";
import { reviewVisibilityAction } from "../review-actions";

export const metadata: Metadata = { title: "Reviews" };

const DATE = new Intl.DateTimeFormat("en-NG", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const FILTERS = [
  { key: "all", label: "All" },
  { key: "low", label: "1 or 2 stars" },
  { key: "hidden", label: "Hidden" },
] as const;

/** Every rating of shops and riders; low ones to look into, and hiding abusive ones. */
export default async function OpsReviewsPage({ searchParams }: PageProps<"/ops/reviews">) {
  const actor = await getActor();
  if (!actor) return null;
  const { view: raw } = await searchParams;
  let lists;
  try {
    const [all, low, hidden] = await Promise.all([listReviewsForStaff(actor, "all"), listReviewsForStaff(actor, "low"), listReviewsForStaff(actor, "hidden")]);
    lists = { all, low, hidden };
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include reviews.</Alert>;
  }
  const view = fullestTab(raw, { all: lists.all.length, low: lists.low.length, hidden: lists.hidden.length }, ["all", "low", "hidden"] as const);
  const reviews = lists[view];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Reviews</h1>
        <div className="flex gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-1 text-sm font-semibold">
          {FILTERS.map((f) => (
            <Link key={f.key} href={`/ops/reviews?view=${f.key}` as Route} className={`rounded-[var(--radius-sm)] px-3 py-1.5 ${view === f.key ? "bg-primary text-primary-fg" : "text-fg-muted"}`}>
              {f.label} ({lists[f.key].length})
            </Link>
          ))}
        </div>
      </div>
      <p className="text-sm text-fg-muted">Customers rate shops and riders after a delivery; businesses rate riders. Hide a review that is abusive or false; hidden ones don&apos;t count.</p>
      {reviews.length === 0 ? (
        <Card>
          <p className="text-fg-muted">No reviews here yet.</p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-2">
          {reviews.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col gap-1 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <Stars rating={r.rating} />
                  <span className="font-bold">{r.about}</span>
                  {r.status === "hidden" && <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-bold text-fg-muted">Hidden</span>}
                </span>
                {r.comment && <span>&quot;{r.comment}&quot;</span>}
                <span className="text-xs text-fg-muted">
                  By {r.author} · {DATE.format(r.at)}
                </span>
              </div>
              <div className="shrink-0">
                <ActionButton
                  action={reviewVisibilityAction}
                  hidden={{ id: r.id, hide: r.status === "hidden" ? "0" : "1" }}
                  label={r.status === "hidden" ? "Show again" : "Hide"}
                  pendingLabel="Saving..."
                  variant="secondary"
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
