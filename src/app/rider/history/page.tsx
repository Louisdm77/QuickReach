import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderHistory, type RiderHistoryItem } from "@/modules/logistics/server";
import { format, fromDto } from "@/platform/money";
import { PageTitle } from "../../_components/app-shell";

export const metadata: Metadata = { title: "History" };

const dayLabel = new Intl.DateTimeFormat("en-NG", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Lagos" });
const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

const OUTCOME: Record<RiderHistoryItem["outcome"], [string, string]> = {
  delivered: ["Delivered", "bg-success/15 text-success"],
  in_progress: ["In progress", "bg-info/15 text-info"],
  handed_back: ["Handed back", "bg-surface text-fg-muted"],
  cancelled: ["Cancelled by business", "bg-surface text-fg-muted"],
};

/** Every job the rider took, grouped by day. */
export default async function RiderHistoryPage() {
  await requireSession("/rider/history");
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");
  const items = await getRiderHistory(actor);

  const days = new Map<string, RiderHistoryItem[]>();
  for (const item of items) {
    const key = dayLabel.format(item.takenAt);
    days.set(key, [...(days.get(key) ?? []), item]);
  }

  if (items.length === 0) {
    return <><PageTitle back={{ href: "/rider", label: "Jobs" }}>History</PageTitle><p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-6 text-center text-fg-muted">No jobs yet. Jobs you accept will show here.</p></>;
  }
  return (
    <>
      <PageTitle back={{ href: "/rider", label: "Jobs" }}>History</PageTitle>
      {[...days.entries()].map(([day, list]) => {
        const earned = list.reduce((sum, i) => sum + (i.pay ? BigInt(i.pay.amount_minor) : 0n), 0n);
        const currency = list.find((i) => i.pay)?.pay?.currency;
        return (
          <section key={day} className="flex flex-col gap-2" aria-label={day}>
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-fg-muted">{day}</h2>
              {currency && <span className="text-sm font-semibold tabular-nums">{format(fromDto({ amount_minor: earned.toString(), currency }))}</span>}
            </div>
            <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
              {list.map((i) => {
                const [label, tone] = OUTCOME[i.outcome];
                return (
                  <li key={`${i.reference}-${i.takenAt.toISOString()}`} className="flex flex-col gap-1 border-b border-border p-4 last:border-b-0">
                    <div className="flex items-start justify-between gap-3">
                      <span className="font-semibold">
                        {i.pickupArea} → {i.dropoffArea}
                      </span>
                      {i.pay ? <span className="shrink-0 font-bold tabular-nums text-success">+{format(fromDto(i.pay))}</span> : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>
                      <span>
                        {i.businessName} · {time.format(i.takenAt)}
                        {i.finishedAt && i.outcome === "delivered" ? ` to ${time.format(i.finishedAt)}` : ""}
                      </span>
                    </div>
                    {i.outcome === "handed_back" && i.releaseReason && <p className="text-xs text-fg-muted">Reason: {i.releaseReason}</p>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}
