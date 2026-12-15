import type { Metadata, Route } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderStatement, type RiderStatement } from "@/modules/logistics/server";
import { format, fromDto, type MoneyDto } from "@/platform/money";
import { PageTitle } from "../../_components/app-shell";
import { PrintButton } from "../_components/print-button";

export const metadata: Metadata = { title: "Weekly statement" };

const dayMonth = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const dayMonthYear = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });
const weekday = new Intl.DateTimeFormat("en-NG", { weekday: "long", day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const when = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const naira = (m: MoneyDto) => format(fromDto(m), "en-NG", { hideZeroMinor: true });
const isZero = (m: MoneyDto) => BigInt(m.amount_minor) === 0n;

const STATUS: Record<RiderStatement["withdrawals"][number]["status"], [string, string]> = {
  processing: ["On its way", "bg-info/15 text-info"],
  paid: ["Paid", "bg-success/15 text-success"],
  failed: ["Failed, money returned", "bg-danger/15 text-danger"],
  reversed: ["Reversed, money returned", "bg-danger/15 text-danger"],
};

/** One week of the rider's money: balance at the start, what came in and went out, and the balance at the end. */
export default async function RiderStatementPage({ searchParams }: Partial<PageProps<"/rider/statement">> = {}) {
  await requireSession("/rider/statement");
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");
  const params = searchParams ? await searchParams : {};
  const s = await getRiderStatement(actor, typeof params.week === "string" ? params.week : undefined);
  const lastDay = new Date(s.weekEnd.getTime() - 1);
  const range = `${dayMonth.format(s.weekStart)} to ${dayMonthYear.format(lastDay)}`;

  return (
    <>
      <PageTitle back={{ href: "/rider/earnings", label: "Earnings" }} sub={s.isCurrentWeek ? `${range} (this week, so far)` : range}>
        Weekly statement
      </PageTitle>

      <nav aria-label="Choose a week" className="flex items-center justify-between gap-2 print:hidden">
        {s.previousWeek ? (
          <Link href={`/rider/statement?week=${s.previousWeek}` as Route} className="rounded-full border border-border bg-bg px-4 py-2 text-sm font-bold">
            ← Week before
          </Link>
        ) : (
          <span />
        )}
        <PrintButton />
        {s.nextWeek ? (
          <Link href={`/rider/statement?week=${s.nextWeek}` as Route} className="rounded-full border border-border bg-bg px-4 py-2 text-sm font-bold">
            Week after →
          </Link>
        ) : (
          <span />
        )}
      </nav>

      <section aria-labelledby="sum-h" className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
        <h2 id="sum-h" className="font-semibold">Summary</h2>
        <dl className="flex flex-col gap-1.5 text-sm">
          <Row label={`Balance on ${dayMonth.format(s.weekStart)}`} value={naira(s.openingBalance)} />
          <Row label={`Earned (${s.paidJobs} paid ${s.paidJobs === 1 ? "job" : "jobs"})`} value={`+ ${naira(s.earned)}`} tone="text-success" />
          <Row label="Withdrawn to your bank" value={`− ${naira(s.withdrawn)}`} />
          {!isZero(s.returned) && <Row label="Failed withdrawals put back" value={`+ ${naira(s.returned)}`} />}
          {!isZero(s.other) && <Row label="Corrections by Deliverr" value={BigInt(s.other.amount_minor) < 0n ? `− ${naira({ ...s.other, amount_minor: (-BigInt(s.other.amount_minor)).toString() })}` : `+ ${naira(s.other)}`} />}
        </dl>
        <div className="flex items-baseline justify-between border-t border-border pt-2">
          <span className="font-bold">{s.isCurrentWeek ? "Balance now" : `Balance on ${dayMonth.format(lastDay)}`}</span>
          <span className="text-xl font-bold tabular-nums">{naira(s.closingBalance)}</span>
        </div>
        <p className="text-xs text-fg-muted">Balance includes pay that is still settling (it becomes withdrawable 24 hours after each job).</p>
      </section>

      <section aria-labelledby="days-h" className="flex flex-col gap-2">
        <h2 id="days-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">Day by day</h2>
        <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg">
          {s.days.map((d) => (
            <li key={d.day.toISOString()} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span>{weekday.format(d.day)}</span>
              <span className="flex items-baseline gap-3 tabular-nums">
                <span className="text-fg-muted">{d.jobs === 0 ? "No jobs" : `${d.jobs} ${d.jobs === 1 ? "job" : "jobs"}`}</span>
                <span className="w-24 text-right font-semibold">{naira(d.pay)}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="wd-h" className="flex flex-col gap-2">
        <h2 id="wd-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">Withdrawals this week</h2>
        {s.withdrawals.length === 0 ? (
          <p className="rounded-[var(--radius-lg)] border border-border bg-bg p-4 text-sm text-fg-muted">No withdrawals this week.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg">
            {s.withdrawals.map((w) => {
              const [label, tone] = STATUS[w.status];
              return (
                <li key={w.at.toISOString()} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-semibold">{when.format(w.at)}</span>
                    <span className="text-fg-muted">{w.to ?? "Bank transfer"}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <span className="font-semibold tabular-nums">{naira(w.amount)}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{label}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

function Row({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-fg-muted">{label}</dt>
      <dd className={`font-semibold tabular-nums ${tone}`}>{value}</dd>
    </div>
  );
}
