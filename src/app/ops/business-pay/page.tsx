import type { Metadata } from "next";
import { getActor } from "@/modules/identity/server";
import { listBusinessBalances } from "@/modules/payments/server";
import { format, fromDto, toMajorString } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, Card } from "@/ui";
import { PayoutForm } from "../_components/payout-form";
import { Withdrawal } from "../_components/withdrawal-status";
import { recordBusinessPayoutAction } from "../payout-actions";

export const metadata: Metadata = { title: "Business pay" };

const date = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });

/** Item money from customers' orders that QuickReach owes each business. */
export default async function OpsBusinessPayPage() {
  const actor = await getActor();
  if (!actor) return null;
  let businesses;
  try {
    businesses = await listBusinessBalances(actor);
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include business pay.</Alert>;
  }
  const owing = businesses.filter((b) => fromDto(b.owed).amountMinor > 0n);
  const total = owing.reduce((sum, b) => sum + fromDto(b.owed).amountMinor, 0n);

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Business pay</h1>
        <p className="text-sm text-fg-muted">
          When a customer&apos;s order is delivered, the price of the items belongs to the business (QuickReach keeps only the delivery fee). Businesses
          withdraw it to their own bank account themselves, in the app (Money tab), through Paystack. Nothing to do here unless you paid someone outside
          the app.
        </p>
      </div>
      <Card className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-fg-muted">Owed to businesses now</span>
        <span className="text-2xl font-extrabold tabular-nums">{owing[0] ? format({ amountMinor: total, currency: fromDto(owing[0].owed).currency }) : "₦0.00"}</span>
      </Card>

      {businesses.length === 0 && <p className="text-sm text-fg-muted">No business has sold anything through the shop yet.</p>}
      <ul className="flex flex-col gap-3">
        {businesses.map((b) => {
          const owed = fromDto(b.owed);
          return (
            <li key={b.organizationId}>
              <Card className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-lg font-semibold">{b.name}</p>
                    <p className="text-sm text-fg-muted">
                      {b.city}
                      {b.phone ? (
                        <>
                          {" · "}
                          <a className="text-primary" href={`tel:${b.phone}`}>
                            {formatPhoneNational(b.phone)}
                          </a>
                        </>
                      ) : null}
                      {` · ${b.ordersThisWeek} ${b.ordersThisWeek === 1 ? "order" : "orders"} delivered this week`}
                      {b.lastPaidAt ? ` · last paid ${date.format(b.lastPaidAt)}` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs uppercase tracking-wide text-fg-muted">Owed</p>
                    <p className="text-xl font-bold tabular-nums">{format(owed)}</p>
                  </div>
                </div>
                <Withdrawal bank={b.bankAccount} withdrawing={b.withdrawing} where="Money" />
                {owed.amountMinor > 0n && (
                  <details className="rounded-[var(--radius-md)] border border-border p-3">
                    <summary className="cursor-pointer text-sm font-bold text-fg-muted">Paid this business outside the app? Record it</summary>
                    <div className="mt-3">
                      <PayoutForm
                        action={recordBusinessPayoutAction.bind(null, b.organizationId, owed.currency)}
                        owed={toMajorString(owed).replace(/\.00$/, "")}
                        back="/ops/business-pay"
                      />
                    </div>
                  </details>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}
