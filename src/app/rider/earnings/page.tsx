import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderEarnings } from "@/modules/payments/server";
import { format, fromDto } from "@/platform/money";
import { loadPayoutPanel, PayoutPanel } from "../../_components/payout-panel";
import { PageTitle } from "../../_components/app-shell";

export const metadata: Metadata = { title: "Earnings" };

const day = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

export default async function RiderEarningsPage() {
  await requireSession("/rider/earnings");
  const actor = await getActor();
  if (!actor?.driverId) redirect("/rider");
  const [e, panel] = await Promise.all([getRiderEarnings(actor), loadPayoutPanel(actor, { kind: "driver", driverId: actor.driverId })]);

  return (
    <>
      <PageTitle back={{ href: "/rider", label: "Jobs" }}>Earnings</PageTitle>
      <PayoutPanel data={panel} who={{ kind: "driver" }} />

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
