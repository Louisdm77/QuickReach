import type { Metadata } from "next";
import Link from "next/link";
import { listMySends } from "@/modules/logistics/server";
import { format, fromDto } from "@/platform/money";
import { buttonClasses, Card, DeliveryStatusBadge } from "@/ui";
import { AutoRefresh } from "../_components/action-button";
import { customerOrGate } from "../_components/customer-gate";

export const metadata: Metadata = { title: "Send a package" };

const when = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const LIVE = ["searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning"];

/** Send a package to someone, and see the ones already sent. */
export default async function SendPage() {
  const { actor, gate } = await customerOrGate("/send");
  if (!actor) return gate;
  const sends = await listMySends(actor);

  return (
    <>
      {sends.some((s) => LIVE.includes(s.status)) && <AutoRefresh seconds={10} />}
      <Card className="flex flex-col gap-3 border-2 border-primary">
        <h1 className="text-2xl font-bold">Send a package</h1>
        <p className="text-fg-muted">A QuickReach rider collects it from you and takes it to anyone in town. You see the price first and pay online.</p>
        <Link href="/send/new" className={buttonClasses("primary", true)}>
          Send a package
        </Link>
      </Card>

      <section className="flex flex-col gap-3" aria-labelledby="sent-h">
        <h2 id="sent-h" className="font-semibold">
          Your packages
        </h2>
        {sends.length === 0 && <p className="text-sm text-fg-muted">Nothing sent yet.</p>}
        <ul className="flex flex-col gap-3">
          {sends.map((s) => (
            <li key={s.reference}>
              <Link href={`/send/${s.reference}`} className="block">
                <Card className="flex items-start justify-between gap-3 transition hover:border-primary">
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="font-semibold">To {s.recipientName}</p>
                    <p className="truncate text-sm text-fg-muted">{s.dropoff}</p>
                    <p className="text-xs text-fg-muted">
                      {when.format(s.createdAt)} · {s.reference}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {s.status === "pending" ? (
                      <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-warning">Waiting for payment</span>
                    ) : (
                      <DeliveryStatusBadge status={s.status} />
                    )}
                    <span className="font-bold tabular-nums">{format(fromDto(s.fee))}</span>
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
