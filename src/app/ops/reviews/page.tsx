import type { Metadata } from "next";
import { getActor } from "@/modules/identity/server";
import { type AdminReview, listReviewsForStaff } from "@/modules/reviews/server";
import { Alert } from "@/ui";
import { CountTabs } from "../_components/queue-tabs";
import { PauseForm } from "../_components/pause-form";
import { setReviewHiddenAction } from "./actions";

export const metadata: Metadata = { title: "Reviews" };

const time = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });
const VIEWS = ["low", "recent", "hidden"] as const;
type View = (typeof VIEWS)[number];

/** Ratings customers left for shops and riders: hide abusive or fake ones (with a reason) and restore them. */
export default async function OpsReviewsPage({ searchParams }: PageProps<"/ops/reviews">) {
  const actor = await getActor();
  if (!actor) return null;
  const raw = (await searchParams).view;
  const view: View = typeof raw === "string" && (VIEWS as readonly string[]).includes(raw) ? (raw as View) : "low";
  let lists: Record<View, AdminReview[]>;
  try {
    const [low, recent, hidden] = await Promise.all(VIEWS.map((v) => listReviewsForStaff(actor, v)));
    lists = { low: low!, recent: recent!, hidden: hidden! };
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include reviews.</Alert>;
  }
  const reviews = lists[view];
  return (
    <>
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">Reviews</h1>
        <p className="text-sm text-fg-muted">
          Ratings customers gave shops and riders. Hide one only if it is abusive, fake or about the wrong order: hidden reviews disappear from the shop page
          and stop counting in the rating. Every change needs a reason and is recorded.
        </p>
        <CountTabs
          base="/ops/reviews"
          current={view}
          tabs={[
            { key: "low", label: "Low ratings (1-2 stars)", count: lists.low.length },
            { key: "recent", label: "All recent", count: lists.recent.length },
            { key: "hidden", label: "Hidden", count: lists.hidden.length },
          ]}
        />
      </div>
      {reviews.length === 0 && <p className="text-sm text-fg-muted">Nothing here.</p>}
      <ul className="flex flex-col gap-2">
        {reviews.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4 text-sm sm:flex-row sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              <p>
                <span className="font-bold text-warning" aria-label={`${r.rating} out of 5 stars`}>
                  {"★".repeat(r.rating)}
                  <span className="text-fg-muted">{"★".repeat(5 - r.rating)}</span>
                </span>{" "}
                <span className="font-semibold">{r.target === "vendor" ? "Shop" : "Rider"}: {r.about}</span>
              </p>
              {r.comment ? <p className="whitespace-pre-wrap">{r.comment}</p> : <p className="text-fg-muted">No comment.</p>}
              <p className="text-xs text-fg-muted">
                By {r.author} · {time.format(r.at)}
                {r.status === "hidden" ? " · hidden" : ""}
              </p>
            </div>
            <div className="sm:w-72">
              <PauseForm
                action={setReviewHiddenAction.bind(null, r.id, r.status === "published")}
                paused={r.status === "hidden"}
                what="review"
                effect={r.status === "published" ? "It disappears from the shop page and stops counting in the rating." : "It shows again and counts in the rating."}
                labels={{ pause: "Hide review", resume: "Restore review" }}
              />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
