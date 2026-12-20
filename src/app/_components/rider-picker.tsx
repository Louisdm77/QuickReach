import Link from "next/link";
import Image from "next/image";
import type { AvailableRider, RiderRequest } from "@/modules/logistics";
import type { FormState } from "../_lib/form-state";
import { ActionButton, SecondsLeft } from "./action-button";
import { RatingBadge } from "./stars";

const TIME = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Africa/Lagos" });

/**
 * While a delivery is looking for a rider. For the first minute the app offers
 * it to the nearest riders by itself and this only says so. After that, the
 * free riders nearby are listed, each with an "Ask" button: asking keeps the
 * job for that rider for a couple of minutes. Doing nothing is fine too: the
 * app keeps looking.
 */
export function RiderPicker({
  riders,
  request,
  reference,
  action,
  minutes,
  chooseAt,
  canChoose,
  returnTo,
}: {
  riders: AvailableRider[];
  request: RiderRequest;
  reference: string;
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  minutes: number;
  /** The automatic search goes first: the list opens at this time. */
  chooseAt: Date;
  canChoose: boolean;
  /** Where "Back to delivery" on a rider's profile returns to. Defaults to the personal send page. */
  returnTo?: string;
}) {
  const back = encodeURIComponent(returnTo ?? `/send/${reference}`);
  if (request?.state === "waiting") {
    return (
      <div className="flex flex-col gap-1 rounded-[var(--radius-lg)] border-2 border-accent bg-bg p-4 text-sm">
        <p className="font-bold">Waiting for {request.firstName} to accept</p>
        <p className="text-fg-muted">
          The job is kept for {request.firstName} until {TIME.format(request.until)}. If they don&apos;t take it, we go back to finding a rider for you and
          you can choose someone else.
        </p>
      </div>
    );
  }
  if (!canChoose) {
    return (
      <div className="flex flex-col gap-1 rounded-[var(--radius-lg)] border border-border bg-bg p-4 text-sm">
        <p className="font-bold">Finding the nearest rider</p>
        <p className="text-fg-muted">
          We&apos;re offering this job to the riders closest to the pickup. If none of them takes it, you can choose a rider yourself in{" "}
          <SecondsLeft until={chooseAt} />.
        </p>
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-labelledby="choose-rider-h">
      <div className="flex flex-col gap-1">
        <h2 id="choose-rider-h" className="font-bold">
          Choose a rider yourself (optional)
        </h2>
        {request?.state === "declined" && <p className="text-sm font-semibold text-warning">{request.firstName} can&apos;t take this one. Choose someone else, or wait for any rider.</p>}
        {request?.state === "ran_out" && <p className="text-sm font-semibold text-warning">{request.firstName} didn&apos;t answer in time. Choose someone else, or wait for any rider.</p>}
        <p className="text-sm text-fg-muted">
          We&apos;re still looking. These riders are free nearby right now: ask one and the job is kept for them for {minutes} minutes. Or do nothing and
          we&apos;ll keep offering it to riders.
        </p>
      </div>
      {riders.length === 0 ? (
        <p className="text-sm text-fg-muted">No free riders online nearby at the moment. We&apos;ll keep looking.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {riders.map((r) => (
            <li key={r.driverId} className="flex items-center justify-between gap-3 py-3">
              <span className="flex min-w-0 items-center gap-3">
                <Image src={r.photoUrl} alt={r.firstName} width={48} height={48} unoptimized className="h-12 w-12 shrink-0 rounded-full object-cover" />
                <span className="flex min-w-0 flex-col">
                <span className="flex flex-wrap items-center gap-2 font-bold">
                  <Link href={`/riders/${r.driverId}?from=${back}`} className="text-primary underline-offset-2 hover:underline focus-visible:underline">
                    {r.firstName}
                  </Link>
                  <RatingBadge average={r.ratingAverage} count={r.ratingCount} />
                </span>
                <span className="text-sm text-fg-muted">
                  {r.vehicle} · {r.deliveries} {r.deliveries === 1 ? "delivery" : "deliveries"} done
                  {r.distanceKm !== null ? ` · ${r.distanceKm} km away` : ""}
                </span>
                <Link href={`/riders/${r.driverId}?from=${back}`} className="mt-1 text-xs font-semibold text-primary hover:underline">
                  View rider profile →
                </Link>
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
