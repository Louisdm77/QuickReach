import type { Metadata } from "next";
import type { Route } from "next";
import Link from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { getPublicRiderProfile } from "@/modules/fleet/server";
import { RatingBadge, Stars } from "../../_components/stars";
import { buttonClasses, Card } from "@/ui";

export const metadata: Metadata = { title: "Rider profile" };

export default async function PublicRiderPage({ params, searchParams }: PageProps<"/riders/[id]">) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const rider = await getPublicRiderProfile(id);
  if (!rider) notFound();
  const requestedReturn = typeof query.from === "string" ? query.from : "";
  const returnPath = requestedReturn.startsWith("/send/") ? requestedReturn.slice(6) : requestedReturn.startsWith("/t/") ? requestedReturn.slice(3) : "";
  const backHref = /^[A-Za-z0-9_-]+$/.test(returnPath) && (requestedReturn.startsWith("/send/") || requestedReturn.startsWith("/t/")) ? requestedReturn : "/send";
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <Link href={backHref as Route} className="text-sm font-semibold text-primary hover:underline">← Back to delivery</Link>
      <Card className="flex flex-col items-center gap-3 py-7 text-center">
        {rider.photoUrl ? (
          <Image src={rider.photoUrl} alt={rider.name} width={112} height={112} unoptimized className="h-28 w-28 rounded-full object-cover" />
        ) : (
          <span className="flex h-28 w-28 items-center justify-center rounded-full bg-surface text-fg-muted" aria-hidden>
            <svg viewBox="0 0 24 24" className="h-10 w-10 fill-none stroke-current" strokeWidth="1.6" aria-hidden>
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c.8-4.2 3.5-6.3 8-6.3s7.2 2.1 8 6.3" />
            </svg>
          </span>
        )}
        <div className="flex flex-col items-center gap-1">
          <h1 className="text-2xl font-bold">{rider.name}</h1>
          <p className="text-sm text-fg-muted">Deliverr rider · {rider.city}</p>
          <RatingBadge average={rider.ratingAverage} count={rider.ratingCount} />
        </div>
        <div className="grid w-full grid-cols-2 gap-3 pt-2">
          <div className="rounded-[var(--radius-lg)] bg-surface p-3">
            <p className="text-2xl font-bold tabular-nums">{rider.deliveries.toLocaleString("en-NG")}</p>
            <p className="text-xs text-fg-muted">Completed deliveries</p>
          </div>
          <div className="rounded-[var(--radius-lg)] bg-surface p-3">
            <p className="text-2xl font-bold tabular-nums">{rider.ratingCount.toLocaleString("en-NG")}</p>
            <p className="text-xs text-fg-muted">Customer ratings</p>
          </div>
        </div>
        {rider.vehicle && <p className="text-sm text-fg-muted">{rider.vehicle}</p>}
      </Card>
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Customer reviews</h2>
          <span className="text-sm text-fg-muted">{rider.reviews.length} {rider.reviews.length === 1 ? "written review" : "written reviews"}</span>
        </div>
        {rider.reviews.length === 0 ? (
          <Card><p className="text-sm text-fg-muted">No written reviews yet. Customer ratings will appear here as they come in.</p></Card>
        ) : (
          <div className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg px-4">
            {rider.reviews.map((review, index) => (
              <article key={review.at.toISOString() + "-" + index} className="flex flex-col gap-2 py-4">
                <div className="flex items-center justify-between gap-3">
                  <Stars rating={review.rating} />
                  <time className="text-xs text-fg-muted" dateTime={review.at.toISOString()}>{review.at.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}</time>
                </div>
                <p className="text-sm leading-relaxed">{review.comment}</p>
              </article>
            ))}
          </div>
        )}
      </section>
      <Link href={backHref as Route} className={buttonClasses("primary", true)}>Back to delivery</Link>
    </div>
  );
}
