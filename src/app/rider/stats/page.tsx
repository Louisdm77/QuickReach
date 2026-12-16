import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderStats, STATS_WINDOW_DAYS } from "@/modules/logistics/server";
import { getMyRiderReviews } from "@/modules/reviews/server";
import { Card } from "@/ui";
import { PageTitle } from "../../_components/app-shell";
import { Stars } from "../../_components/stars";

export const metadata: Metadata = { title: "Your stats" };

const short = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const since = new Intl.DateTimeFormat("en-NG", { month: "long", year: "numeric", timeZone: "Africa/Lagos" });

/** How the rider is doing: offers, finished jobs, ratings. All from their own records. */
export default async function RiderStatsPage() {
  await requireSession("/rider/stats");
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");
  const [stats, reviews] = await Promise.all([getRiderStats(actor), getMyRiderReviews(actor)]);
  const { offers, jobs } = stats;
  const tips: string[] = [];
  if (offers.missed > 0) tips.push("Offers you don't answer in time count as missed. Keep Dehlivar open, or turn on phone alerts, while you're online.");
  if (offers.declined > offers.accepted && offers.declined > 2) tips.push("You decline more offers than you accept. Go offline when you can't take jobs, so offers go to riders who can.");
  if (jobs.lateToPickup > 0) tips.push("If you don't reach the pickup in time, the job moves to another rider. Tap \"I'm on my way\" straight after accepting.");
  if (jobs.handedBack > 0) tips.push("Handing jobs back delays the customer. Only accept jobs you can finish.");

  return (
    <>
      <PageTitle sub={`Your last ${STATS_WINDOW_DAYS} days, from your own job records.`}>Your stats</PageTitle>

      <div className="grid grid-cols-2 gap-3">
        <Rate
          label="Acceptance"
          value={offers.acceptanceRate}
          detail={`${offers.accepted} accepted · ${offers.declined} declined · ${offers.missed} missed`}
          empty="No offers yet"
        />
        <Rate
          label="Completion"
          value={jobs.completionRate}
          detail={`${jobs.completed} finished · ${jobs.handedBack} handed back · ${jobs.lateToPickup} late to pickup`}
          empty="No jobs yet"
        />
      </div>

      <Link href="/rider/reviews" className="block">
        <Card className="flex items-center justify-between gap-3 border border-border transition hover:border-primary/40">
          <span className="flex items-center gap-3">
            <span className="font-display text-3xl font-extrabold tabular-nums">{reviews.average === null ? "–" : reviews.average.toFixed(1)}</span>
            <span className="flex flex-col gap-0.5">
              {reviews.average !== null ? <Stars rating={reviews.average} /> : <span className="text-sm font-semibold">No ratings yet</span>}
              <span className="text-xs text-fg-muted">{reviews.count} {reviews.count === 1 ? "rating" : "ratings"} from customers</span>
            </span>
          </span>
          <span className="text-sm font-bold text-primary">Reviews →</span>
        </Card>
      </Link>

      <div className="grid grid-cols-2 gap-3">
        <Card className="flex flex-col gap-1 border border-border">
          <span className="text-xs font-semibold text-fg-muted">Deliveries done</span>
          <span className="text-2xl font-extrabold tabular-nums">{stats.lifetimeJobs}</span>
          <span className="text-xs text-fg-muted">All time</span>
        </Card>
        <Card className="flex flex-col gap-1 border border-border">
          <span className="text-xs font-semibold text-fg-muted">Riding with Dehlivar</span>
          <span className="text-base font-extrabold">{since.format(stats.memberSince)}</span>
          <span className="text-xs text-fg-muted">Member since</span>
        </Card>
      </div>

      {tips.length > 0 && (
        <section aria-labelledby="tips-h" className="flex flex-col gap-2">
          <h2 id="tips-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">How to improve</h2>
          <ul className="flex flex-col gap-2">
            {tips.map((t) => (
              <li key={t} className="rounded-[var(--radius-lg)] border border-border bg-bg p-3 text-sm">{t}</li>
            ))}
          </ul>
        </section>
      )}

      {reviews.reviews.length > 0 && (
        <section aria-labelledby="latest-h" className="flex flex-col gap-2">
          <h2 id="latest-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">Latest feedback</h2>
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
            {reviews.reviews.slice(0, 3).map((r, i) => (
              <li key={i} className="flex flex-col gap-1 p-3">
                <span className="flex items-center justify-between"><Stars rating={r.rating} size="text-sm" /><span className="text-xs text-fg-muted">{short.format(r.at)}</span></span>
                {r.comment && <span className="text-sm">{r.comment}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-center text-xs text-fg-muted">
        Acceptance counts offers you accepted, declined or let run out. Offers another rider took first, and jobs cancelled by others, don&apos;t count against you.
      </p>
    </>
  );
}

function Rate({ label, value, detail, empty }: { label: string; value: number | null; detail: string; empty: string }) {
  const tone = value === null ? "text-fg-muted" : value >= 80 ? "text-success" : value >= 60 ? "text-warning" : "text-danger";
  return (
    <Card className="flex flex-col gap-2 border border-border">
      <span className="text-xs font-semibold text-fg-muted">{label}</span>
      <span className={`text-3xl font-extrabold tabular-nums ${tone}`}>{value === null ? "–" : `${value}%`}</span>
      {value !== null && (
        <span className={`h-1.5 w-full overflow-hidden rounded-full bg-surface ${tone}`} aria-hidden>
          <span className="block h-full rounded-full bg-current" style={{ width: `${value}%` }} />
        </span>
      )}
      <span className="text-xs leading-snug text-fg-muted">{value === null ? empty : detail}</span>
    </Card>
  );
}
