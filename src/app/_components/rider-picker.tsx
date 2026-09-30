import type { AvailableRider, RiderRequest } from "@/modules/logistics";
import { ActionButton } from "./action-button";
import { RatingBadge } from "./stars";
import type { FormState } from "../_lib/form-state";

const TIME = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/**
 * Free riders near the pickup, with their rating: ask one, or leave it to the
 * first rider who accepts. Server-rendered; the page refreshes itself.
 */
export function RiderPicker({
  riders,
  requested,
  reference,
  action,
  minutes,
}: {
  riders: AvailableRider[];
  requested: RiderRequest;
  reference: string;
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  minutes: number;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-labelledby="pick-rider">
      <div className="flex flex-col gap-0.5">
        <h2 id="pick-rider" className="font-display text-lg font-extrabold">
          Choose your rider (optional)
        </h2>
        <p className="text-sm text-fg-muted">
          {requested
            ? `Waiting for ${requested.firstName} to accept (until ${TIME.format(requested.until)}). If they don't, every rider nearby can take it.`
            : `Every rider nearby can already take it. Or ask one yourself: they get ${minutes} minutes to accept.`}
        </p>
      </div>
      {riders.length === 0 ? (
        <p className="text-sm text-fg-muted">No free riders online near the pickup right now. The first rider to come online and accept takes it.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {riders.map((r) => (
            <li key={r.driverId} className="flex items-center gap-3 rounded-[var(--radius-md)] border border-border p-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft font-display text-lg font-extrabold" aria-hidden>
                {r.firstName.slice(0, 1)}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-x-2 font-bold">
                  {r.firstName} <RatingBadge average={r.rating} count={r.ratings} />
                </span>
                <span className="truncate text-xs text-fg-muted">
                  {r.distanceKm !== null ? `${r.distanceKm} km away · ` : ""}
                  {r.deliveries} {r.deliveries === 1 ? "delivery" : "deliveries"} · {r.vehicle}
                </span>
              </span>
              <span className="w-24 shrink-0">
                <ActionButton action={action} hidden={{ reference, driverId: r.driverId }} label="Ask" pendingLabel="Asking..." variant="secondary" />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
