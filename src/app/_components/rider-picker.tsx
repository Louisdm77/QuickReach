import type { AvailableRider, RiderRequest } from "@/modules/logistics";
import type { FormState } from "../_lib/form-state";
import { ActionButton } from "./action-button";

const TIME = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Africa/Lagos" });

/**
 * While a delivery is looking for a rider: the free riders nearby, each with an
 * "Ask" button. Asking keeps the job for that rider for a few minutes.
 * Doing nothing is fine too: the first rider to accept gets it.
 */
export function RiderPicker({
  riders,
  request,
  reference,
  action,
  minutes,
}: {
  riders: AvailableRider[];
  request: RiderRequest;
  reference: string;
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  minutes: number;
}) {
  if (request?.state === "waiting") {
    return (
      <div className="flex flex-col gap-1 rounded-[var(--radius-lg)] border-2 border-accent bg-bg p-4 text-sm">
        <p className="font-bold">Waiting for {request.firstName} to accept</p>
        <p className="text-fg-muted">
          The job is kept for {request.firstName} until {TIME.format(request.until)}. If they don&apos;t take it, it opens to every rider again and you can
          choose someone else.
        </p>
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-labelledby="choose-rider-h">
      <div className="flex flex-col gap-1">
        <h2 id="choose-rider-h" className="font-bold">
          Choose a rider (optional)
        </h2>
        {request?.state === "declined" && <p className="text-sm font-semibold text-warning">{request.firstName} can&apos;t take this one. Choose someone else, or wait for any rider.</p>}
        {request?.state === "ran_out" && <p className="text-sm font-semibold text-warning">{request.firstName} didn&apos;t answer in time. Choose someone else, or wait for any rider.</p>}
        <p className="text-sm text-fg-muted">
          Riders free nearby right now. Ask one and the job is kept for them for {minutes} minutes. Or do nothing: the first rider to accept gets it.
        </p>
      </div>
      {riders.length === 0 ? (
        <p className="text-sm text-fg-muted">No free riders online nearby at the moment. We&apos;ll keep looking.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {riders.map((r) => (
            <li key={r.driverId} className="flex items-center justify-between gap-3 py-3">
              <span className="flex min-w-0 flex-col">
                <span className="font-bold">{r.firstName}</span>
                <span className="text-sm text-fg-muted">
                  {r.vehicle} · {r.deliveries} {r.deliveries === 1 ? "delivery" : "deliveries"} done
                  {r.distanceKm !== null ? ` · ${r.distanceKm} km away` : ""}
                </span>
              </span>
              <ActionButton action={action} hidden={{ reference, driverId: r.driverId }} label="Ask" pendingLabel="Asking..." variant="secondary" fullWidth={false} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
