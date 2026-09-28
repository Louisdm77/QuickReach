import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderEarnings } from "@/modules/payments/server";
import { format, fromDto } from "@/platform/money";
import { Card } from "@/ui";

export const metadata: Metadata = { title: "Earnings" };

const day = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

export default async function RiderEarningsPage() {
  await requireSession("/rider/earnings");
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");
  const e = await getRiderEarnings(actor);
  const owed = fromDto(e.owed);

  return (
    <>
      <Card className="flex flex-col gap-1 border-primary/40 bg-primary/5">
        <p className="text-sm text-fg-muted">QuickReach owes you</p>
        <p className="text-4xl font-extrabold tabular-nums">{format(owed)}</p>
        <p className="text-sm text-fg-muted">
          {owed.amountMinor > 0n ? "QuickReach pays this into your bank account. Payments you receive show below." : "You're all paid up."}
        </p>
      </Card>

      <div className="grid grid-cols-2 gap-3">
        <Stat label="Today" value={format(fromDto(e.today))} note={`${e.deliveredToday} ${e.deliveredToday === 1 ? "delivery" : "deliveries"}`} />
        <Stat label="This week" value={format(fromDto(e.thisWeek))} note={`${e.deliveredThisWeek} ${e.deliveredThisWeek === 1 ? "delivery" : "deliveries"}`} />
      </div>

      <section className="flex flex-col gap-2" aria-labelledby="completed-heading">
        <h2 id="completed-heading" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">
          Completed jobs
        </h2>
        {e.completed.length === 0 ? (
          <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-4 text-sm text-fg-muted">
            No completed jobs yet. Go online on the Jobs tab to start earning.
          </p>
        ) : (
          <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
            {e.completed.map((c) => (
              <li key={c.reference} className="flex items-center justify-between gap-3 border-b border-border p-4 last:border-b-0">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-semibold">
                    {c.businessName} → {c.dropoffArea}
                  </span>
                  <span className="text-sm text-fg-muted">{day.format(c.deliveredAt)}</span>
                </span>
                <span className="shrink-0 font-bold tabular-nums text-success">+{format(fromDto(c.pay))}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="payouts-heading">
        <h2 id="payouts-heading" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">
          Payments to you
        </h2>
        {e.payouts.length === 0 ? (
          <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-4 text-sm text-fg-muted">No payments yet.</p>
        ) : (
          <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
            {e.payouts.map((p, i) => (
              <li key={`${p.paidAt.toISOString()}-${i}`} className="flex items-center justify-between gap-3 border-b border-border p-4 last:border-b-0">
                <span className="flex flex-col">
                  <span className="font-semibold">Paid to you</span>
                  <span className="text-sm text-fg-muted">{day.format(p.paidAt)}</span>
                </span>
                <span className="font-bold tabular-nums">{format(fromDto(p.amount))}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
      <span className="text-sm text-fg-muted">{label}</span>
      <span className="text-xl font-bold tabular-nums">{value}</span>
      <span className="text-xs text-fg-muted">{note}</span>
    </div>
  );
}
