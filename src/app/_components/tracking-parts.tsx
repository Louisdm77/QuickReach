import type { Route } from "next";
import Image from "next/image";
import Link from "next/link";
import { type MapMarker, MapView } from "@/ui";
import { RatingBadge } from "./stars";

/**
 * The pieces of a tracking screen: a big map across the top, then a panel
 * that slides up over it with the progress, the rider and the codes.
 */

const STEP_OF: Record<string, number> = {
  pending: -1,
  searching_for_driver: 0,
  assigned: 1,
  at_pickup: 2,
  picked_up: 3,
  in_transit: 4,
  failed: 4,
  returning: 4,
  returned: 4,
  delivered: 5,
};

/** Map on top (edge to edge) with an optional back button over it. */
export function TrackingMap({ markers, back, label }: { markers: MapMarker[]; back?: { href: string; label: string }; label: string }) {
  const first = markers[0];
  return (
    <div className="relative -mx-4 -mt-5">
      {first && <MapView center={first} markers={markers} fitOnce label={label} className="h-[42vh] min-h-72" bare />}
      {back && (
        <Link
          href={back.href as Route}
          aria-label={back.label}
          className="absolute left-4 top-4 z-[5] flex h-11 w-11 items-center justify-center rounded-full bg-bg text-fg shadow-md"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 18 9 12l6-6" />
          </svg>
        </Link>
      )}
    </div>
  );
}

/** The panel that slides up over the map. */
export function TrackingPanel({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative z-[5] -mx-4 -mt-10 flex flex-col gap-4 rounded-t-[28px] bg-surface px-4 pb-4 pt-3 shadow-[0_-8px_24px_rgb(20_32_26/0.08)]">
      <span className="mx-auto h-1.5 w-10 rounded-full bg-border" aria-hidden />
      {children}
    </div>
  );
}

/** Kicker line and big headline. */
export function TrackingHeadline({ kicker, children }: { kicker?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      {kicker && <span className="text-sm font-bold text-primary">{kicker}</span>}
      <h1 className="text-[26px] leading-tight">{children}</h1>
    </div>
  );
}

/** Paid, rider coming, picked up, delivered. */
export function TrackingSteps({ status }: { status: string }) {
  if (["cancelled", "disputed", "dispute_resolved"].includes(status)) return null;
  const at = STEP_OF[status] ?? -1;
  const labels = [status === "pending" ? "Awaiting payment" : "Paid", "Rider assigned", "At pickup", "Package collected", "On the way", "Delivered"];
  const exception = status === "failed" ? "Delivery attempt failed. The rider is waiting for the recipient." : status === "returning" ? "Delivery unsuccessful. The package is returning to the sender." : status === "returned" ? "Package returned to the sender." : null;
  return (
    <div className="flex flex-col gap-2">
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Package delivery progress">
        {labels.map((label, i) => (
          <li key={label} className="flex flex-col gap-1.5" aria-current={i === at ? "step" : undefined}>
            <span className={`h-1.5 rounded-full ${i <= at ? "bg-primary" : "bg-border"}`} />
            <span className={`text-xs ${i === at ? "font-bold text-fg" : "text-fg-muted"}`}>{label}</span>
          </li>
        ))}
      </ol>
      {exception && <p role="status" className="rounded-[var(--radius-md)] bg-warning/15 p-3 text-sm font-medium text-warning">{exception}</p>}
    </div>
  );
}

/** The rider, with a big call button. */
export function RiderCard({ name, vehicle, phone, note, ratingAverage, ratingCount, profileHref, photoUrl }: { name: string; vehicle: string | null; phone?: string | null; note?: string; ratingAverage?: number | null; ratingCount?: number; profileHref?: string; photoUrl?: string | null }) {
  return (
    <div className="flex items-center gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-3.5">
      {photoUrl ? (
        <Image src={photoUrl} alt={name} width={48} height={48} unoptimized className="h-12 w-12 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-soft font-display text-xl font-extrabold" aria-hidden>
          {name.slice(0, 1)}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col leading-snug">
        <span className="flex flex-wrap items-center gap-2 text-base font-bold">{profileHref ? <Link href={profileHref as Route} className="hover:underline focus-visible:underline">{name}</Link> : name}{ratingAverage !== undefined && ratingCount !== undefined && <RatingBadge average={ratingAverage} count={ratingCount} />}</span>
        {profileHref && <Link href={profileHref as Route} className="mt-0.5 w-fit text-xs font-semibold text-primary hover:underline">View rider profile →</Link>}
        {vehicle && <span className="truncate text-sm text-fg-muted">{vehicle}</span>}
        {note && <span className="text-xs text-fg-muted">{note}</span>}
      </span>
      {phone && (
        <a href={`tel:${phone}`} aria-label={`Call ${name}`} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-fg">
          <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 4h4l2 5-3 2a11 11 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 6a2 2 0 0 1 2-2" />
          </svg>
        </a>
      )}
    </div>
  );
}

/** A code to hand over, big and easy to read out. */
export function CodeBox({ label, hint, code, tone = "accent" }: { label: string; hint: string; code: string; tone?: "accent" | "plain" }) {
  return (
    <div className={`flex items-center justify-between gap-3 rounded-[var(--radius-lg)] px-4 py-3.5 ${tone === "accent" ? "bg-accent text-accent-fg" : "border border-border bg-bg"}`}>
      <span className="flex flex-col leading-snug">
        <span className="text-sm font-bold">{label}</span>
        <span className="text-xs">{hint}</span>
      </span>
      <span className="font-display text-3xl font-extrabold tracking-[0.2em] tabular-nums">{code}</span>
    </div>
  );
}
