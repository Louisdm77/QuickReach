import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { BUSY_LOOKBACK_DAYS, getRiderBusyAreas } from "@/modules/logistics/server";
import { PageTitle } from "../../_components/app-shell";

export const metadata: Metadata = { title: "Busy areas" };

/** 0 → "midnight", 8 → "8am", 12 → "noon", 15 → "3pm". */
const hourText = (h: number) => (h === 0 ? "midnight" : h === 12 ? "noon" : h < 12 ? `${h}am` : `${h - 12}pm`);

/** Where riders are needed: jobs waiting now and areas that are usually busy at this time. Area names and counts only. */
export default async function RiderBusyAreasPage() {
  await requireSession("/rider/busy");
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");
  const busy = await getRiderBusyAreas(actor);
  const from = hourText(busy.hour);
  const to = hourText((busy.hour + 2) % 24);

  return (
    <>
      <PageTitle back={{ href: "/rider", label: "Jobs" }} sub={`Where the work is in ${busy.cityName}, by pickup area.`}>
        Busy areas
      </PageTitle>

      <section aria-labelledby="now-h" className="flex flex-col gap-2">
        <h2 id="now-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">Waiting for a rider now</h2>
        {busy.waitingTotal === 0 ? (
          <p className="rounded-[var(--radius-lg)] border border-border bg-bg p-4 text-sm text-fg-muted">No jobs are waiting right now. Stay online and new jobs near you will come to your phone.</p>
        ) : (
          <>
            <p className="text-sm">
              <span className="font-bold">{busy.waitingTotal}</span> {busy.waitingTotal === 1 ? "job is" : "jobs are"} waiting for a rider.
            </p>
            <Bars rows={busy.waitingNow} tone="bg-primary" />
          </>
        )}
      </section>

      <section aria-labelledby="usual-h" className="flex flex-col gap-2">
        <h2 id="usual-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">
          Usually busy from {from} to {to}
        </h2>
        {busy.usuallyBusy.length === 0 ? (
          <p className="rounded-[var(--radius-lg)] border border-border bg-bg p-4 text-sm text-fg-muted">Not enough jobs at this time of day yet to show a pattern.</p>
        ) : (
          <>
            <Bars rows={busy.usuallyBusy} tone="bg-primary/40" />
            <p className="text-xs text-fg-muted">Jobs picked up in each area between {from} and {to} over the last {BUSY_LOOKBACK_DAYS / 7} weeks.</p>
          </>
        )}
      </section>

      <section className="flex flex-col gap-1 rounded-[var(--radius-lg)] border border-border bg-surface p-4 text-sm">
        <h2 className="font-semibold">Good to know</h2>
        <p className="text-fg-muted">Jobs go to the nearest free riders first, so waiting close to a busy area usually means more offers. Busy areas change through the day, so check again later.</p>
      </section>
    </>
  );
}

function Bars({ rows, tone }: { rows: { area: string; jobs: number }[]; tone: string }) {
  const top = Math.max(...rows.map((r) => r.jobs), 1);
  return (
    <ul className="flex flex-col gap-2.5 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
      {rows.map((r) => (
        <li key={r.area} className="flex flex-col gap-1">
          <span className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate font-semibold">{r.area}</span>
            <span className="shrink-0 tabular-nums text-fg-muted">
              {r.jobs} {r.jobs === 1 ? "job" : "jobs"}
            </span>
          </span>
          <span className="h-2 w-full overflow-hidden rounded-full bg-surface" aria-hidden>
            <span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.max(6, Math.round((r.jobs / top) * 100))}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
