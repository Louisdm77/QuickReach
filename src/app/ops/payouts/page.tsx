import type { Metadata } from "next";
import { getActor } from "@/modules/identity/server";
import { listRiderBalances } from "@/modules/payments/server";
import { format, fromDto, toMajorString } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, Card } from "@/ui";
import { PayoutForm } from "../_components/payout-form";
import { Withdrawal } from "../_components/withdrawal-status";
import { recordRiderPayoutAction } from "../payout-actions";

export const metadata: Metadata = { title: "Rider pay" };

const date = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });

export default async function OpsPayoutsPage() {
  const actor = await getActor();
  if (!actor) return null;
  let riders;
  try {
    riders = await listRiderBalances(actor);
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include rider pay.</Alert>;
  }
  const owing = riders.filter((r) => fromDto(r.owed).amountMinor > 0n);
  const total = owing.reduce((sum, r) => sum + fromDto(r.owed).amountMinor, 0n);

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Rider pay</h1>
        <p className="text-sm text-fg-muted">
          Riders earn their share of each delivery they complete. They withdraw it to their own bank account themselves, in the app (Earnings tab), and it
          is sent through Paystack. Nothing to do here unless you paid someone outside the app.
        </p>
      </div>
      <Card className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-fg-muted">Owed to riders now</span>
        <span className="text-2xl font-extrabold tabular-nums">{owing[0] ? format({ amountMinor: total, currency: fromDto(owing[0].owed).currency }) : "₦0.00"}</span>
      </Card>

      {riders.length === 0 && <p className="text-sm text-fg-muted">No rider has earned anything yet.</p>}
      <ul className="flex flex-col gap-3">
        {riders.map((r) => {
          const owed = fromDto(r.owed);
          return (
            <li key={r.driverId}>
              <Card className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-lg font-semibold">{r.name}</p>
                    <p className="text-sm text-fg-muted">
                      {r.city}
                      {r.phone ? (
                        <>
                          {" · "}
                          <a className="text-primary" href={`tel:${r.phone}`}>
                            {formatPhoneNational(r.phone)}
                          </a>
                        </>
                      ) : null}
                      {` · ${r.deliveredThisWeek} this week`}
                      {r.lastPaidAt ? ` · last paid ${date.format(r.lastPaidAt)}` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs uppercase tracking-wide text-fg-muted">Owed</p>
                    <p className="text-xl font-bold tabular-nums">{format(owed)}</p>
                  </div>
                </div>
                <Withdrawal bank={r.bankAccount} withdrawing={r.withdrawing} where="Earnings" />
                {owed.amountMinor > 0n && (
                  <details className="rounded-[var(--radius-md)] border border-border p-3">
                    <summary className="cursor-pointer text-sm font-bold text-fg-muted">Paid this rider outside the app? Record it</summary>
                    <div className="mt-3">
                      <PayoutForm action={recordRiderPayoutAction.bind(null, r.driverId, owed.currency)} owed={toMajorString(owed).replace(/\.00$/, "")} />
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
