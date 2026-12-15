import type { Metadata, Route } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderHistory, type RiderHistoryItem } from "@/modules/logistics/server";
import { format, fromDto } from "@/platform/money";

export const metadata: Metadata = { title: "History" };

const dayLabel = new Intl.DateTimeFormat("en-NG", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Lagos" });
const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

const OUTCOME: Record<RiderHistoryItem["outcome"], [string, string]> = {
  delivered: ["Delivered", "bg-success/15 text-success"],
  returned: ["Brought back", "bg-warning/15 text-warning"],
  in_progress: ["In progress", "bg-info/15 text-info"],
  handed_back: ["Handed back", "bg-surface text-fg-muted"],
  cancelled: ["Cancelled", "bg-surface text-fg-muted"],
};

const PERIODS = { week: "This week", month: "This month", all: "All" } as const;
const SHOW = { all: "All jobs", delivered: "Delivered", returned: "Brought back", handed_back: "Handed back", cancelled: "Cancelled" } as const;
type Period = keyof typeof PERIODS;
type Show = keyof typeof SHOW;

/** Lagos midnight at the start of this week (Monday) or month. */
function periodStart(period: Period, now = new Date()): Date | null {
  if (period === "all") return null;
  const lagos = new Date(now.getTime() + 60 * 60 * 1000); // Lagos is UTC+1, no daylight saving
  const y = lagos.getUTCFullYear();
  const m = lagos.getUTCMonth();
  const d = lagos.getUTCDate();
  const start = period === "month" ? Date.UTC(y, m, 1) : Date.UTC(y, m, d - ((lagos.getUTCDay() + 6) % 7));
  return new Date(start - 60 * 60 * 1000);
}

/** Every job the rider took, grouped by day, with filters. Tap a job for its details. */
export default async function RiderHistoryPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  await requireSession("/rider/history");
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");
  const query = (await searchParams) ?? {};
  const period: Period = typeof query.period === "string" && query.period in PERIODS ? (query.period as Period) : "all";
  const show: Show = typeof query.show === "string" && query.show in SHOW ? (query.show as Show) : "all";
  const all = await getRiderHistory(actor);
  const from = periodStart(period);
  const items = all.filter((i) => (from === null || i.takenAt >= from) && (show === "all" || i.outcome === show));

  const days = new Map<string, RiderHistoryItem[]>();
  for (const item of items) {
    const key = dayLabel.format(item.takenAt);
    days.set(key, [...(days.get(key) ?? []), item]);
  }
  const href = (next: { period?: Period; show?: Show }) => {
    const p = next.period ?? period;
    const s = next.show ?? show;
    const params = new URLSearchParams();
    if (p !== "all") params.set("period", p);
    if (s !== "all") params.set("show", s);
    const q = params.toString();
    return (q ? `/rider/history?${q}` : "/rider/history") as Route;
  };
  const earned = items.reduce((sum, i) => sum + (i.pay ? BigInt(i.pay.amount_minor) : 0n), 0n);
  const currency = items.find((i) => i.pay)?.pay?.currency;

  return (
    <>
      <nav aria-label="Filter jobs" className="flex flex-col gap-2">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {(Object.keys(PERIODS) as Period[]).map((p) => (
            <Chip key={p} href={href({ period: p })} active={p === period}>{PERIODS[p]}</Chip>
          ))}
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {(Object.keys(SHOW) as Show[]).map((s) => (
            <Chip key={s} href={href({ show: s })} active={s === show}>{SHOW[s]}</Chip>
          ))}
        </div>
      </nav>

      {all.length === 0 ? (
        <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-6 text-center text-fg-muted">No jobs yet. Jobs you accept will show here.</p>
      ) : items.length === 0 ? (
        <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-6 text-center text-fg-muted">
          No jobs match these filters. <Link href={"/rider/history" as Route} className="font-semibold text-primary underline">Show all</Link>
        </p>
      ) : (
        <>
          <p className="text-sm text-fg-muted">
            {items.length} {items.length === 1 ? "job" : "jobs"}
            {currency ? <> · earned <strong className="text-fg">{format(fromDto({ amount_minor: earned.toString(), currency }), "en-NG", { hideZeroMinor: true })}</strong></> : null}
          </p>
          {[...days.entries()].map(([day, list]) => {
            const dayEarned = list.reduce((sum, i) => sum + (i.pay ? BigInt(i.pay.amount_minor) : 0n), 0n);
            const dayCurrency = list.find((i) => i.pay)?.pay?.currency;
            return (
              <section key={day} className="flex flex-col gap-2" aria-label={day}>
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-semibold uppercase tracking-wide text-fg-muted">{day}</h2>
                  {dayCurrency && <span className="text-sm font-semibold tabular-nums">{format(fromDto({ amount_minor: dayEarned.toString(), currency: dayCurrency }))}</span>}
                </div>
                <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
                  {list.map((i) => {
                    const [label, tone] = OUTCOME[i.outcome];
                    return (
                      <li key={`${i.reference}-${i.takenAt.toISOString()}`} className="border-b border-border last:border-b-0">
                        <Link href={`/rider/history/${i.reference}` as Route} className="flex flex-col gap-1 p-4 transition hover:bg-surface">
                          <div className="flex items-start justify-between gap-3">
                            <span className="font-semibold">
                              {i.pickupArea} → {i.dropoffArea}
                            </span>
                            {i.pay ? <span className="shrink-0 font-bold tabular-nums text-success">+{format(fromDto(i.pay))}</span> : <span className="shrink-0 text-sm text-primary" aria-hidden>›</span>}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>
                            <span>
                              {i.businessName} · {time.format(i.takenAt)}
                            </span>
                          </div>
                          {i.releaseReason && <p className="text-sm text-fg-muted">{i.releaseReason}</p>}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </>
  );
}

function Chip({ href, active, children }: { href: Route; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-10 shrink-0 items-center rounded-full border px-3.5 text-sm font-semibold ${active ? "border-primary bg-primary text-white" : "border-border bg-bg text-fg"}`}
    >
      {children}
    </Link>
  );
}
