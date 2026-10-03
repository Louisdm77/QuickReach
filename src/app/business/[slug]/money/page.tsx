import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { getBusinessEarnings } from "@/modules/payments/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { Alert } from "@/ui";
import { loadPayoutPanel, PayoutPanel } from "../../../_components/payout-panel";

export const metadata: Metadata = { title: "Money" };

const day = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const STATUS: Record<string, string> = {
  pending: "Waiting for you",
  confirmed: "Getting ready",
  preparing: "Getting ready",
  ready: "With the rider",
  fulfilled: "Delivered",
  cancelled: "Cancelled (refunded)",
  refunded: "Refunded",
};

/** What customers paid for the business's items, and what Deliverr has sent them. */
export default async function BusinessMoneyPage({ params }: PageProps<"/business/[slug]/money">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  let money;
  let panel;
  try {
    [money, panel] = await Promise.all([getBusinessEarnings(actor, business.id), loadPayoutPanel(actor, { kind: "organization", organizationId: business.id })]);
  } catch {
    return <Alert tone="info">Your role in this business doesn&apos;t include money.</Alert>;
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Money</h1>
        <p className="text-fg-muted">
          {money.commissionPercent > 0
            ? `When customers order from your shop, you get the price of your items less Deliverr's ${money.commissionPercent}% commission. The amounts below are what you receive.`
            : "When customers order from your shop, you get the full price of your items. Deliverr keeps only the delivery fee."}{" "}
          Once an order is delivered, the money is in your balance and you can withdraw it to your bank.
        </p>
      </div>

      <PayoutPanel data={panel} who={{ kind: "organization", organizationId: business.id, slug: business.slug }} />

      <dl className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-4">
          <dt className="text-sm text-fg-muted">On the way</dt>
          <dd className="text-xl font-bold tabular-nums">{format(fromDto(money.onTheWay))}</dd>
          <dd className="text-xs text-fg-muted">Yours once delivered</dd>
        </div>
        <div className="flex flex-col gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-4">
          <dt className="text-sm text-fg-muted">Sold this week</dt>
          <dd className="text-xl font-bold tabular-nums">{format(fromDto(money.salesThisWeek))}</dd>
          <dd className="text-xs text-fg-muted">Delivered since Monday</dd>
        </div>
      </dl>

      <section className="flex flex-col gap-2" aria-labelledby="sales-h">
        <h2 id="sales-h" className="font-semibold">
          Sales
        </h2>
        {money.sales.length === 0 ? (
          <p className="text-sm text-fg-muted">No sales yet. Add products and open your shop on the Products tab.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg text-sm">
            {money.sales.map((s) => (
              <li key={s.reference} className="flex items-center justify-between gap-3 p-3">
                <span className="flex flex-col">
                  <span className="font-medium">{s.reference}</span>
                  <span className="text-fg-muted">
                    {day.format(s.at)} · {STATUS[s.status] ?? s.status}
                  </span>
                </span>
                <span className={`font-bold tabular-nums ${s.status === "cancelled" || s.status === "refunded" ? "text-fg-muted line-through" : ""}`}>
                  {format(fromDto(s.items))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

    </>
  );
}
