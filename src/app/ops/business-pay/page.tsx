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

/** Item money from customers' orders that Dehlivar owes each business. */
export default async function OpsBusinessPayPage() {
  const actor = await getActor();
  if (!actor) return null;
  let businesses;
  try {
    businesses = await listBusinessBalances(actor);
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include business pay.</Alert>;
  }
  const owing = businesses.filter((b) => fromDto(b.owed).amountMinor > 0n || fromDto(b.branchOwed).amountMinor > 0n);
  const total = owing.reduce((sum, b) => sum + fromDto(b.owed).amountMinor + fromDto(b.branchOwed).amountMinor, 0n);

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Business pay</h1>
        <p className="text-sm text-fg-muted">
          When an order is delivered, its earnings belong to the branch that fulfilled it. Branch managers handle their branch withdrawals in Dehlivar. This page is only for recording legacy business-wide manual payouts made outside the app.
        </p>
      </div>
      <Card className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-fg-muted">Total owed across businesses and outlets</span>
        <span className="text-2xl font-extrabold tabular-nums">{owing[0] ? format({ amountMinor: total, currency: fromDto(owing[0].owed).currency }) : "₦0.00"}</span>
      </Card>

      {businesses.length === 0 && <p className="text-sm text-fg-muted">No business has sold anything through the shop yet.</p>}
      <ul className="flex flex-col gap-3">
        {businesses.map((b) => {
          const owed = fromDto(b.owed);
          const branchOwed = fromDto(b.branchOwed);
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
                    <p className="text-xs uppercase tracking-wide text-fg-muted">Legacy balance</p>
                    <p className="text-xl font-bold tabular-nums">{format(owed)}</p>
                    <p className="mt-2 text-xs uppercase tracking-wide text-fg-muted">Branch balances</p>
                    <p className="text-lg font-semibold tabular-nums">{format(branchOwed)}</p>
                  </div>
                </div>
                {owed.amountMinor > 0n && <Withdrawal bank={b.bankAccount} withdrawing={b.withdrawing} where="Money" />}
                {branchOwed.amountMinor > 0n && <p className="text-sm text-fg-muted">Branch managers can see and withdraw these balances from their own branch Money page.</p>}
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
