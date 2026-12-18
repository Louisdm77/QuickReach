import type { Metadata } from "next";
import { getActor } from "@/modules/identity/server";
import { type AdminRefund, type CompletedRefund, type DayFigures, getMoneyReport, listCardDisputes, listCompletedRefunds, listFailedRefunds, listRecentWithdrawals, listRefundsAwaitingConfirmation, listShopCommissions, shopCommissionBps } from "@/modules/payments/server";
import { type CurrencyCode, format, fromDto, money } from "@/platform/money";
import { Alert, Card } from "@/ui";
import { DetailsForm } from "../../account/profile-forms";
import { CheckRefundForm, RetryRefundForm } from "../_components/refund-forms";
import { checkRefundAction, retryRefundAction, saveShopCommissionAction, setShopCommissionAction } from "../payout-actions";
import { ShopCommissionForm } from "../_components/shop-commission-form";

export const metadata: Metadata = { title: "Money" };

const dayLong = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const dateTime = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

export default async function OpsMoneyPage() {
  const actor = await getActor();
  if (!actor) return null;
  let report;
  try {
    report = await getMoneyReport(actor);
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include money reports.</Alert>;
  }
  const withdrawals = await listRecentWithdrawals(actor).catch(() => []);
  const failedRefunds = await listFailedRefunds(actor).catch(() => []);
  const waitingRefunds = await listRefundsAwaitingConfirmation(actor).catch(() => []);
  const disputes = await listCardDisputes(actor).catch(() => []);
  const completedRefunds = await listCompletedRefunds(actor).catch(() => []);
  const commissionPercent = (await shopCommissionBps().catch(() => 0)) / 100;
  const shopRates = await listShopCommissions(actor).catch(() => ({ overrides: [], shops: [] }));
  const c = report.currency;
  const m = (v: bigint) => format(money(v, c), "en-NG", { hideZeroMinor: true });

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Money</h1>
        <p className="text-sm text-fg-muted">
          A delivery&apos;s fee counts on the day it is delivered. &quot;Kept&quot; is the delivery and service fees minus the rider&apos;s pay, plus your
          commission on shop sales. The rest of the item money belongs to the business, so it is never counted as kept.
        </p>
      </div>

      {failedRefunds.length > 0 && (
        <section className="flex flex-col gap-2 rounded-[var(--radius-lg)] border-2 border-danger/40 bg-danger/5 p-4" aria-labelledby="failed-refunds-h">
          <h2 id="failed-refunds-h" className="font-semibold text-danger">
            Failed refunds ({failedRefunds.length})
          </h2>
          <p className="text-sm text-fg-muted">
            Paystack definitely refused these, reported them failed, or never received them. Retrying asks Paystack again first and is refused if any refund for
            the payment is still in progress there. If a retry fails again, refund by bank transfer and note it in the history.
          </p>
          <ul className="flex flex-col gap-2">
            {failedRefunds.map((r) => (
              <li key={r.id} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border bg-bg p-3 text-sm sm:flex-row sm:items-start sm:justify-between">
                <RefundDetails r={r} />
                <div className="flex w-full flex-col gap-2 sm:w-72">
                  <RetryRefundForm action={retryRefundAction} refundId={r.id} />
                  <CheckRefundForm action={checkRefundAction} refundId={r.id} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {waitingRefunds.length > 0 && (
        <section className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-labelledby="waiting-refunds-h">
          <h2 id="waiting-refunds-h" className="font-semibold">
            Refunds awaiting confirmation ({waitingRefunds.length})
          </h2>
          <p className="text-sm text-fg-muted">
            Sent to Paystack but not confirmed yet. They may still go through, so they can&apos;t be retried and must not be refunded another way. We check them
            with Paystack every few minutes; &quot;needs-attention&quot; means Paystack needs the customer&apos;s bank details: finish it in the Paystack dashboard.
          </p>
          <ul className="flex flex-col gap-2">
            {waitingRefunds.map((r) => (
              <li key={r.id} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border p-3 text-sm sm:flex-row sm:items-start sm:justify-between">
                <RefundDetails r={r} />
                <div className="w-full sm:w-56">
                  <CheckRefundForm action={checkRefundAction} refundId={r.id} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {completedRefunds.length > 0 && (
        <details className="group rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          <summary className="cursor-pointer font-semibold">Completed refunds (latest {completedRefunds.length})</summary>
          <p className="mt-2 text-sm text-fg-muted">Refunds Paystack has confirmed as paid back, newest first, with who asked for them and what happened.</p>
          <ul className="mt-2 flex flex-col gap-2">
            {completedRefunds.map((r) => (
              <li key={r.id} className="rounded-[var(--radius-md)] border border-border p-3 text-sm">
                <CompletedRefundDetails r={r} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {disputes.length > 0 && (
        <section className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-labelledby="disputes-h">
          <h2 id="disputes-h" className="font-semibold">
            Card disputes ({disputes.filter((d) => d.lastEvent !== "resolved").length} open)
          </h2>
          <p className="text-sm text-fg-muted">
            A customer asked their bank to reverse a card payment. Answer open disputes in the Paystack dashboard before Paystack&apos;s deadline, with the
            order&apos;s proof (delivery photo, codes, chat). If the customer wins, record the money returned in the history.
          </p>
          <ul className="flex flex-col divide-y divide-border text-sm">
            {disputes.map((d) => (
              <li key={d.disputeId} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold">
                    {d.kind === "order" ? "Order" : d.kind === "delivery" ? "Delivery" : "Payment"} {d.forReference ?? "(not found in Dehlivar)"}
                  </span>
                  <span className="text-fg-muted">
                    {d.lastEvent === "resolved" ? `Resolved: ${d.resolution ?? d.status}` : `Open (${d.status})`} · {dateTime.format(d.at)} · Paystack dispute {d.disputeId}
                  </span>
                </span>
                {d.amount && <span className="font-bold tabular-nums">{format(fromDto(d.amount))}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">What Dehlivar charges</h2>
        <p className="text-sm text-fg-muted">
          Commission is your share of the item money on each shop order. It comes out of what the shop receives when the order is delivered; the customer
          pays the same price. Changing it only affects orders placed from now on. The service fee per order and the rider&apos;s share are set with each
          city&apos;s prices, under Cities.
        </p>
        <DetailsForm
          action={saveShopCommissionAction}
          fields={[{ name: "commission", label: "Commission on shop sales (%)", value: String(commissionPercent), hint: "For example 10. Use 0 for none." }]}
        />
        <details className="rounded-[var(--radius-md)] border border-border p-3" open={shopRates.overrides.length > 0}>
          <summary className="cursor-pointer text-sm font-semibold">
            Shops with their own rate ({shopRates.overrides.length})
          </summary>
          <p className="mt-2 text-sm text-fg-muted">
            Give a partner shop a different rate. Like the main rate, it only applies to orders placed after you save it. Changes need a reason and are
            recorded.
          </p>
          {shopRates.overrides.length > 0 && (
            <ul className="mt-2 flex flex-col divide-y divide-border text-sm">
              {shopRates.overrides.map((o) => (
                <li key={o.organizationId} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-medium">{o.shop}</span>
                  <span className="text-fg-muted">
                    <strong className="text-fg">{o.bps / 100}%</strong> since {dateTime.format(o.since)}
                    {o.setBy ? ` · set by ${o.setBy}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3">
            <ShopCommissionForm action={setShopCommissionAction} shops={shopRates.shops} mainPercent={commissionPercent} />
          </div>
        </details>
      </Card>

      <DownloadReport />

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Kept today" value={m(report.totals.today.kept)} note={`${report.totals.today.delivered} delivered`} />
        <Tile label="Kept, last 7 days" value={m(report.totals.last7.kept)} note={`${report.totals.last7.delivered} delivered`} />
        <Tile label="Kept this month" value={m(report.totals.thisMonth.kept)} note={`from ${m(report.totals.thisMonth.fees)} in fees`} />
        <Tile label="Owed to riders now" value={format(fromDto(report.owedToRiders), "en-NG", { hideZeroMinor: true })} note="See Rider pay" />
        <Tile label="Owed to businesses now" value={format(fromDto(report.owedToBusinesses), "en-NG", { hideZeroMinor: true })} note="For delivered orders. See Business pay" />
        <Tile label="Held for orders on the way" value={format(fromDto(report.heldForOrders), "en-NG", { hideZeroMinor: true })} note="Paid by customers, not delivered yet" />
        <Tile label="Items sold this month" value={m(report.totals.thisMonth.itemSales)} note="Customers' orders, delivered" />
        <Tile label="Refunds not finished" value={format(fromDto(report.refundsPending), "en-NG", { hideZeroMinor: true })} note="See Refunds below" />
      </dl>

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">What Dehlivar kept each day (last 14 days)</h2>
        <KeptChart days={report.days.slice(0, 14).reverse()} currency={c} />
      </Card>

      <section className="flex flex-col gap-2" aria-labelledby="daily-heading">
        <h2 id="daily-heading" className="font-semibold">
          Day by day
        </h2>
        <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-bg">
          <table className="w-full min-w-[1100px] text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-fg-muted">
              <tr>
                {["Day", "Requested", "Delivered", "Fees earned", "To riders", "Kept", "Items sold", "Commission", "Paid online", "Paystack fees", "Refunded", "Paid to riders", "Paid to businesses"].map((h, i) => (
                  <th key={h} scope="col" className={`px-3 py-2 font-semibold ${i > 0 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.days.slice(0, 14).map((d) => (
                <DayRow key={d.day} d={d} m={m} />
              ))}
            </tbody>
          </table>
        </div>
        <details className="rounded-[var(--radius-lg)] border border-border bg-bg">
          <summary className="cursor-pointer p-3 text-sm font-semibold text-primary">Earlier days</summary>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm">
              <tbody>
                {report.days.slice(14).map((d) => (
                  <DayRow key={d.day} d={d} m={m} />
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      {withdrawals.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="withdrawals-heading">
          <h2 id="withdrawals-heading" className="font-semibold">
            Withdrawals on their way or failed
          </h2>
          <p className="text-sm text-fg-muted">Riders and businesses withdraw to their own bank accounts through Paystack. Keep enough money in the Paystack balance.</p>
          <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg text-sm">
            {withdrawals.map((w) => (
              <li key={w.id} className={`flex items-start justify-between gap-3 border-b border-border p-3 last:border-b-0 ${w.status === "failed" || w.status === "reversed" ? "bg-danger/5" : ""}`}>
                <span className="flex flex-col">
                  <span className="font-medium">
                    {w.who} <span className="text-xs font-normal text-fg-muted">({w.kind})</span>
                  </span>
                  <span className="text-fg-muted">
                    {dateTime.format(w.at)} · {w.status === "processing" || w.status === "pending" ? "On its way" : w.status === "failed" ? "Failed, returned to their balance" : "Reversed by the bank, returned to their balance"}
                    {w.failure ? ` · ${w.failure}` : ""}
                  </span>
                </span>
                <span className="font-bold tabular-nums">{format(fromDto(w.amount))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="flex flex-col gap-2" aria-labelledby="payouts-heading">
          <h2 id="payouts-heading" className="font-semibold">
            Payments to riders and businesses
          </h2>
          {report.payouts.length === 0 ? (
            <p className="text-sm text-fg-muted">None recorded yet.</p>
          ) : (
            <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg text-sm">
              {report.payouts.map((p, i) => (
                <li key={`${p.at.toISOString()}-${i}`} className="flex items-start justify-between gap-3 border-b border-border p-3 last:border-b-0">
                  <span className="flex flex-col">
                    <span className="font-medium">
                      {p.to} <span className="text-xs font-normal text-fg-muted">({p.kind === "rider" ? "rider" : "business"})</span>
                    </span>
                    <span className="text-fg-muted">
                      {dateTime.format(p.at)}
                      {p.note ? ` · ${p.note}` : ""}
                      {p.recordedBy ? ` · by ${p.recordedBy}` : ""}
                    </span>
                  </span>
                  <span className="font-bold tabular-nums">{format(fromDto(p.amount))}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="flex flex-col gap-2" aria-labelledby="refunds-heading">
          <h2 id="refunds-heading" className="font-semibold">
            Refunds
          </h2>
          {report.refunds.length === 0 ? (
            <p className="text-sm text-fg-muted">No refunds.</p>
          ) : (
            <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg text-sm">
              {report.refunds.map((r) => (
                <li key={`${r.reference}-${r.at.toISOString()}`} className={`flex items-start justify-between gap-3 border-b border-border p-3 last:border-b-0 ${r.stuck ? "bg-danger/5" : ""}`}>
                  <span className="flex flex-col">
                    <span className="font-medium">
                      {r.business} · {r.reference}
                    </span>
                    <span className="text-fg-muted">
                      {dateTime.format(r.at)} · {REFUND_STATUS[r.status] ?? r.status}
                    </span>
                    {r.stuck && <span className="font-semibold text-danger">Needs you: retry it under Failed refunds at the top of this page.</span>}
                  </span>
                  <span className="font-bold tabular-nums">{format(fromDto(r.amount))}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

const REFUND_STATUS: Record<string, string> = { requested: "Asked Paystack", processing: "Paystack is sending it", succeeded: "Refunded", failed: "Failed" };

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-4">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="text-xl font-bold tabular-nums">{value}</dd>
      <dd className="text-xs text-fg-muted">{note}</dd>
    </div>
  );
}

function DayRow({ d, m }: { d: DayFigures; m: (v: bigint) => string }) {
  return (
    <tr className="border-t border-border">
      <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-medium">
        {dayLong.format(new Date(`${d.day}T00:00:00Z`))}
      </th>
      <Num v={d.requested} />
      <Num v={d.delivered} />
      <Num v={d.fees} fmt={m} />
      <Num v={d.riderPay} fmt={m} />
      <Num v={d.kept} fmt={m} strong />
      <Num v={d.itemSales} fmt={m} />
      <Num v={d.commission} fmt={m} />
      <Num v={d.collectedOnline} fmt={m} />
      <Num v={d.paymentFees} fmt={m} />
      <Num v={d.refunds} fmt={m} />
      <Num v={d.paidToRiders} fmt={m} />
      <Num v={d.paidToBusinesses} fmt={m} />
    </tr>
  );
}

function Num({ v, fmt, strong = false }: { v: number | bigint; fmt?: (v: bigint) => string; strong?: boolean }) {
  const zero = v === 0 || v === 0n;
  return (
    <td className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${zero ? "text-fg-muted" : ""} ${strong ? "font-semibold" : ""}`}>
      {fmt && typeof v === "bigint" ? fmt(v) : String(v)}
    </td>
  );
}

/**
 * One series, so no legend (the heading names it). Columns grow from one
 * baseline with a 4px rounded top; each has a hover tooltip, and the day-by-day
 * table below is the full data view.
 */
function KeptChart({ days, currency }: { days: DayFigures[]; currency: CurrencyCode }) {
  const W = 700;
  const H = 180;
  const top = 20;
  const bottom = 24;
  const plotH = H - top - bottom;
  const slot = W / Math.max(days.length, 1);
  const barW = Math.min(24, slot - 6);
  const max = days.reduce((mx, d) => (d.kept > mx ? d.kept : mx), 0n);
  const peak = days.findIndex((d) => d.kept === max && max > 0n);
  const fmt = (v: bigint) => format(money(v, currency), "en-NG", { hideZeroMinor: true });
  if (max <= 0n) return <p className="text-sm text-fg-muted">Nothing earned in these days yet. Completed deliveries will show here.</p>;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-48 w-full" role="img" aria-label="Column chart of what Dehlivar kept each day. The table below has the numbers.">
      <line x1="0" x2={W} y1={H - bottom} y2={H - bottom} className="stroke-border" strokeWidth="1" />
      {days.map((d, i) => {
        const h = d.kept > 0n ? Math.max(2, Number((d.kept * BigInt(Math.round(plotH * 100))) / max) / 100) : 0;
        const x = i * slot + (slot - barW) / 2;
        const y = H - bottom - h;
        const r = Math.min(4, h);
        const label = dayLong.format(new Date(`${d.day}T00:00:00Z`));
        return (
          <g key={d.day}>
            {/* Hover target is the whole column slot, bigger than the bar. */}
            <rect x={i * slot} y={top} width={slot} height={plotH + bottom} fill="transparent">
              <title>{`${label}: ${fmt(d.kept)} kept (${d.delivered} delivered)`}</title>
            </rect>
            {h > 0 && (
              <path
                d={`M${x},${H - bottom} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${H - bottom} Z`}
                className="pointer-events-none fill-chart-1"
              />
            )}
            {(i === peak || i === days.length - 1) && d.kept > 0n && (
              <text x={x + barW / 2} y={y - 6} textAnchor="middle" className="fill-fg text-[11px] font-semibold">
                {fmt(d.kept)}
              </text>
            )}
            {(i % 2 === days.length % 2 || i === days.length - 1) && (
              <text x={i * slot + slot / 2} y={H - 6} textAnchor="middle" className="fill-fg-muted text-[11px]">
                {d.day.slice(8)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

const iso = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(d);

/** Download the figures as a PDF: quick picks, or any dates (up to a year). */
function DownloadReport() {
  const now = new Date();
  const today = iso(now);
  const yesterday = iso(new Date(now.getTime() - 86_400_000));
  const weekAgo = iso(new Date(now.getTime() - 6 * 86_400_000));
  const monthStart = `${today.slice(0, 8)}01`;
  const href = (from: string, to: string) => `/ops/money/report?from=${from}&to=${to}`;
  const quick: [string, string, string][] = [
    ["Today", today, today],
    ["Yesterday", yesterday, yesterday],
    ["Last 7 days", weekAgo, today],
    ["This month", monthStart, today],
  ];
  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-labelledby="download-h">
      <h2 id="download-h" className="font-semibold">
        Download a PDF report
      </h2>
      <div className="flex flex-wrap gap-2">
        {quick.map(([label, from, to]) => (
          <a key={label} href={href(from, to)} download className="rounded-full border-2 border-border px-4 py-2 text-sm font-bold hover:border-fg/40">
            {label}
          </a>
        ))}
      </div>
      <form action="/ops/money/report" method="get" className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm font-bold">
          From
          <input type="date" name="from" required defaultValue={monthStart} max={today} className="min-h-11 rounded-[var(--radius-md)] border border-border bg-bg px-3 font-normal" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-bold">
          To
          <input type="date" name="to" required defaultValue={today} max={today} className="min-h-11 rounded-[var(--radius-md)] border border-border bg-bg px-3 font-normal" />
        </label>
        <button type="submit" className="min-h-11 rounded-[var(--radius-md)] bg-primary px-4 font-bold text-primary-fg">
          Download PDF
        </button>
      </form>
      <p className="text-xs text-fg-muted">The PDF has your company name at the top, the totals, every day in the dates you chose, and the payments and refunds in that time.</p>
    </section>
  );
}

/** The facts an admin needs about one refund before acting on it. */
function RefundDetails({ r }: { r: AdminRefund }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="font-semibold">
        {format(fromDto(r.amount))} · {r.kind === "order" ? "Order" : "Delivery"} {r.forReference ?? ""}
      </p>
      <p className="text-fg-muted">{r.reason}</p>
      {r.failureReason && <p className="text-danger">Paystack: {r.failureReason}</p>}
      <p className="text-xs text-fg-muted">
        Paystack status: {r.providerStatus ?? "not checked yet"} · attempts: {r.attempts} · requested {dateTime.format(r.requestedAt)}
        {r.lastAttemptAt ? ` · last sent ${dateTime.format(r.lastAttemptAt)}` : ""}
        {r.checkedAt ? ` · last checked ${dateTime.format(r.checkedAt)}` : ""}
        {r.failedAt ? ` · failed ${dateTime.format(r.failedAt)}` : ""}
      </p>
      <p className="break-all font-mono text-xs text-fg-muted">
        Payment {r.paymentReference}
        {r.refundReference ? ` · refund ref ${r.refundReference}` : ""}
        {r.providerRefundId ? ` · Paystack refund ${r.providerRefundId}` : ""}
      </p>
    </div>
  );
}

const ACTION_LABEL: Record<string, string> = {
  "payment.refund_requested": "Refund asked for",
  "payment.refund_retried": "Refund retried",
  "refund.post_handoff_approved": "Refund approved after handover",
  "order.cancelled_by_admin": "Order cancelled by staff",
  "order.expired_unaccepted": "Order cancelled automatically (not accepted in time)",
  "order.rejected": "Order rejected by the shop",
  "order.cancelled_by_business": "Order cancelled by the shop",
  "order.cancelled_by_customer": "Order cancelled by the customer",
  "order.cancellation_request_approved": "Shop approved the customer's cancellation",
};

/** One confirmed refund and its history (read-only). */
function CompletedRefundDetails({ r }: { r: CompletedRefund }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="font-semibold">
        {format(fromDto(r.amount))} · {r.kind === "order" ? "Order" : "Delivery"} {r.forReference ?? ""}
      </p>
      <p className="text-fg-muted">{r.reason}</p>
      <p className="text-xs text-fg-muted">
        Refunded {r.completedAt ? dateTime.format(r.completedAt) : "(date not recorded)"} · asked for {dateTime.format(r.requestedAt)}
        {r.requestedBy ? ` by ${r.requestedBy}` : ""} · attempts: {r.attempts}
      </p>
      <p className="break-all font-mono text-xs text-fg-muted">
        Payment {r.paymentReference}
        {r.refundReference ? ` · refund ref ${r.refundReference}` : ""}
        {r.providerRefundId ? ` · Paystack refund ${r.providerRefundId}` : ""}
      </p>
      {r.history.length > 0 && (
        <ol className="mt-1 flex flex-col gap-0.5 border-l-2 border-border pl-3 text-xs text-fg-muted">
          {r.history.map((h, i) => (
            <li key={i}>
              {dateTime.format(h.at)} · {ACTION_LABEL[h.action] ?? h.action} · {h.by}
              {h.reason ? `: ${h.reason}` : ""}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
