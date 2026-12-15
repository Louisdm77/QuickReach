import type { Metadata, Route } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderJob, type RiderJobDetail } from "@/modules/logistics/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto, type MoneyDto } from "@/platform/money";
import { Card } from "@/ui";
import { PageTitle } from "../../../_components/app-shell";
import { Stars } from "../../../_components/stars";

export const metadata: Metadata = { title: "Job details" };

const when = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const clock = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const naira = (m: MoneyDto) => format(fromDto(m), "en-NG", { hideZeroMinor: true });

const OUTCOME: Record<RiderJobDetail["outcome"], [string, string]> = {
  delivered: ["Delivered", "bg-success/15 text-success"],
  returned: ["Brought back", "bg-warning/15 text-warning"],
  in_progress: ["In progress", "bg-info/15 text-info"],
  handed_back: ["Handed back", "bg-surface text-fg-muted"],
  cancelled: ["Cancelled", "bg-surface text-fg-muted"],
};

/** One past job: route, what happened when, pay and the customer's rating. Only the rider's own jobs open. */
export default async function RiderJobPage({ params }: PageProps<"/rider/history/[reference]">) {
  const { reference } = await params;
  await requireSession(`/rider/history/${reference}`);
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");
  const job = await getRiderJob(actor, reference).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const [label, tone] = OUTCOME[job.outcome];
  const first = job.timeline[0]?.at;

  return (
    <>
      <PageTitle back={{ href: "/rider/history", label: "History" }} sub={first ? `${job.businessName} · ${when.format(first)}` : job.businessName}>
        {job.reference}
      </PageTitle>

      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${tone}`}>{label}</span>
        {job.distanceKm !== null && <span className="text-sm text-fg-muted">{job.distanceKm} km</span>}
        {job.proofPhotoTaken && <span className="text-sm text-fg-muted">· Proof photo taken</span>}
      </div>
      {job.releaseReason && <p className="rounded-[var(--radius-lg)] bg-surface p-3 text-sm">{job.releaseReason}</p>}

      <Card className="flex flex-col gap-0 border border-border p-0">
        <Stop kind="Pickup" stop={job.pickup} />
        <div className="ml-[1.6rem] h-4 border-l-2 border-dashed border-border" aria-hidden />
        <Stop kind="Drop-off" stop={job.dropoff} />
      </Card>

      {job.pay && (
        <section aria-labelledby="pay-h" className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          <h2 id="pay-h" className="font-semibold">Pay</h2>
          <dl className="flex flex-col gap-1 text-sm">
            <Row term="Delivery fee" value={naira(job.pay.fee)} />
            <Row term="Deliverr's part" value={`− ${naira(job.pay.deliverr)}`} />
            <div className="mt-1 flex items-center justify-between border-t border-border pt-2">
              <dt className="font-semibold">You earned</dt>
              <dd className="text-lg font-extrabold tabular-nums text-success">{naira(job.pay.pay)}</dd>
            </div>
          </dl>
          {job.outcome === "returned" && <p className="text-xs text-fg-muted">You&apos;re paid for bringing a package back when the receiver can&apos;t be reached.</p>}
        </section>
      )}

      <section aria-labelledby="timeline-h" className="flex flex-col gap-2">
        <h2 id="timeline-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">What happened</h2>
        <ol className="flex flex-col rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          {job.timeline.map((t, i) => (
            <li key={`${t.label}-${i}`} className="relative flex gap-3 pb-4 last:pb-0">
              {i < job.timeline.length - 1 && <span className="absolute left-[5px] top-4 h-full w-px bg-border" aria-hidden />}
              <span className={`relative mt-1.5 h-3 w-3 shrink-0 rounded-full ${i === job.timeline.length - 1 ? "bg-primary" : "bg-primary/40"}`} aria-hidden />
              <span className="flex flex-1 items-baseline justify-between gap-3">
                <span className="text-sm font-medium">{t.label}</span>
                <span className="shrink-0 text-xs tabular-nums text-fg-muted">{clock.format(t.at)}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      {job.rating && (
        <section aria-labelledby="rating-h" className="flex flex-col gap-1 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          <h2 id="rating-h" className="text-sm font-semibold">The customer&apos;s rating</h2>
          <Stars rating={job.rating.stars} />
          {job.rating.comment && <p className="text-sm">{job.rating.comment}</p>}
        </section>
      )}

      <section aria-labelledby="problem-h" className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
        <h2 id="problem-h" className="text-sm font-semibold">Something wrong with this job?</h2>
        <p className="text-sm text-fg-muted">Message Deliverr support. The job number is filled in for you, so we can see what happened.</p>
        <div className="flex flex-wrap gap-2">
          <Link href={`/help?topic=delivery_issue&ref=${job.reference}#message` as Route} className="rounded-full border border-border px-4 py-2 text-sm font-bold">
            Report a problem
          </Link>
          <Link href={`/help?topic=payment_issue&ref=${job.reference}#message` as Route} className="rounded-full border border-border px-4 py-2 text-sm font-bold">
            Question about my pay
          </Link>
        </div>
      </section>
    </>
  );
}

function Stop({ kind, stop }: { kind: string; stop: RiderJobDetail["pickup"] }) {
  return (
    <div className="flex gap-3 p-4">
      <span className={`mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-[3px] ${kind === "Pickup" ? "border-primary" : "border-accent"}`} aria-hidden />
      <span className="flex min-w-0 flex-col">
        <span className="text-xs font-semibold text-fg-muted">{kind}</span>
        <span className="font-semibold">{stop.area ?? stop.line1}</span>
        {stop.area && <span className="text-sm text-fg-muted">{stop.line1}</span>}
        {stop.landmark && <span className="text-sm text-fg-muted">{stop.landmark}</span>}
      </span>
    </div>
  );
}

function Row({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-fg-muted">{term}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
