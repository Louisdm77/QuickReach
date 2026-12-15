import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderStats, listRiderJobPay } from "@/modules/logistics/server";
import { format, fromDto, type MoneyDto } from "@/platform/money";
import { loadPayoutPanel, PayoutPanel } from "../../_components/payout-panel";

export const metadata: Metadata = { title: "Earnings" };

const when = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const weekday = new Intl.DateTimeFormat("en-NG", { weekday: "short", timeZone: "Africa/Lagos" });
const naira = (m: MoneyDto) => format(fromDto(m), "en-NG", { hideZeroMinor: true });

/** Balance and withdrawals, then what the rider earned and how each fee was split. */
export default async function RiderEarningsPage() {
  await requireSession("/rider/earnings");
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");
  const [stats, jobs, panel] = await Promise.all([
    getRiderStats(actor),
    listRiderJobPay(actor),
    loadPayoutPanel(actor, { kind: "driver", driverId: actor.driverId }),
  ]);
  const top = stats.lastSevenDays.reduce((max, d) => (BigInt(d.pay.amount_minor) > max ? BigInt(d.pay.amount_minor) : max), 0n);
  const sharePercent = stats.riderShareBps === null ? null : stats.riderShareBps / 100;

  return (
    <>
      <PayoutPanel data={panel} who={{ kind: "driver" }} />

      <div className="grid grid-cols-3 gap-2">
        <Period label="Today" pay={stats.today.pay} jobs={stats.today.jobs} highlight />
        <Period label="This week" pay={stats.week.pay} jobs={stats.week.jobs} />
        <Period label="This month" pay={stats.month.pay} jobs={stats.month.jobs} />
      </div>
      <Link href="/rider/statement" className="flex items-center justify-between rounded-[var(--radius-lg)] border border-border bg-bg px-4 py-3 text-sm font-bold">
        <span>Weekly statement</span>
        <span className="text-primary" aria-hidden>→</span>
      </Link>

      <section aria-labelledby="week-h" className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
        <h2 id="week-h" className="text-sm font-semibold">Last 7 days</h2>
        <ol className="grid h-36 grid-cols-7 items-end gap-1.5">
          {stats.lastSevenDays.map((d, i) => {
            const minor = BigInt(d.pay.amount_minor);
            const height = top === 0n || minor === 0n ? 0 : Math.max(4, Number((minor * 100n) / top));
            const isToday = i === stats.lastSevenDays.length - 1;
            return (
              <li key={d.day.toISOString()} className="flex h-full flex-col items-center justify-end gap-1" aria-label={`${weekday.format(d.day)}: ${naira(d.pay)}, ${d.jobs} ${d.jobs === 1 ? "job" : "jobs"}`}>
                {minor > 0n && <span className="text-[10px] font-semibold tabular-nums text-fg-muted">{d.jobs}</span>}
                <span className={`w-full rounded-t-md ${isToday ? "bg-primary" : "bg-primary/35"}`} style={{ height: `${height}%` }} aria-hidden />
                <span className="h-px w-full bg-border" aria-hidden />
                <span className={`text-[11px] ${isToday ? "font-bold" : "text-fg-muted"}`} aria-hidden>{isToday ? "Today" : weekday.format(d.day)}</span>
              </li>
            );
          })}
        </ol>
        <p className="text-xs text-fg-muted">Bar height is the day&apos;s pay; the number above it is how many jobs you were paid for.</p>
      </section>

      <section aria-labelledby="how-h" className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-surface p-4 text-sm">
        <h2 id="how-h" className="font-semibold">How your pay works</h2>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-fg-muted">
          <li>{sharePercent === null ? "You get a fixed share of each delivery fee." : `You get ${sharePercent}% of each delivery fee.`} Deliverr keeps the rest to run the service. Nothing else is taken off.</li>
          <li>You&apos;re paid when you deliver, and also when you bring a package back because the receiver couldn&apos;t be reached.</li>
          <li>New pay settles for 24 hours, then you can withdraw it. The smallest withdrawal is shown above.</li>
        </ul>
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="jobs-h">
        <h2 id="jobs-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">Paid jobs</h2>
        {jobs.length === 0 ? (
          <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-4 text-sm text-fg-muted">
            No paid jobs yet. Go online on the Jobs tab to start earning.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
            {jobs.map((j) => (
              <li key={j.reference} className="flex flex-col gap-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold">{j.route}</span>
                    <span className="text-xs text-fg-muted">
                      {j.businessName} · {when.format(j.at)}{j.distanceKm !== null ? ` · ${j.distanceKm} km` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 font-bold tabular-nums text-success">+{naira(j.pay)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
                  {j.outcome === "returned" && <span className="rounded-full bg-warning/15 px-2 py-0.5 font-semibold text-warning">Brought back</span>}
                  <span>Fee {naira(j.fee)}</span>
                  <span>You {naira(j.pay)}</span>
                  <span>Deliverr {naira(j.deliverr)}</span>
                  <span className="ml-auto font-mono">{j.reference}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Period({ label, pay, jobs, highlight = false }: { label: string; pay: MoneyDto; jobs: number; highlight?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-col gap-0.5 rounded-[var(--radius-lg)] border p-3 ${highlight ? "border-primary/30 bg-primary-soft" : "border-border bg-bg"}`}>
      <span className="text-xs font-semibold text-fg-muted">{label}</span>
      <span className="truncate text-base font-extrabold tabular-nums">{naira(pay)}</span>
      <span className="text-xs text-fg-muted">{jobs} {jobs === 1 ? "job" : "jobs"}</span>
    </div>
  );
}
