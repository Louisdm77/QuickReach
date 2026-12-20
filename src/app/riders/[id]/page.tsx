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
  // Only our own delivery pages: a personal send, a tracking link, or a business's delivery.
  const SAFE_RETURNS = [/^\/send\/[A-Za-z0-9_-]+$/, /^\/t\/[A-Za-z0-9_-]+$/, /^\/business\/[a-z0-9-]+\/deliveries\/[A-Za-z0-9_-]+$/];
  const fromDelivery = SAFE_RETURNS.some((r) => r.test(requestedReturn));
  const backHref = fromDelivery ? requestedReturn : "/home";
  const backLabel = fromDelivery ? "Back to delivery" : "Back to home";
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <Link href={backHref as Route} className="text-sm font-semibold text-primary hover:underline">← {backLabel}</Link>
      <Card className="flex flex-col items-center gap-3 py-7 text-center">
        {rider.photoUrl ? (
          <Image src={rider.photoUrl} alt={rider.name} width={112} height={112} unoptimized className="h-28 w-28 rounded-full object-cover" />
        ) : (
          <span className="flex h-28 w-28 items-center justify-center rounded-full bg-surface text-fg-muted" aria-label="Rider selfie unavailable">
            <svg viewBox="0 0 24 24" className="h-10 w-10 fill-none stroke-current" strokeWidth="1.8" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 8.5h3l1.5-2h7l1.5 2h3A1.5 1.5 0 0 1 21.5 10v8A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18v-8A1.5 1.5 0 0 1 4 8.5Z" />
              <circle cx="12" cy="13.5" r="3.5" />
            </svg>
          </span>
        )}
        <div className="flex flex-col items-center gap-1">
          <h1 className="text-2xl font-bold">{rider.name}</h1>
          <p className="text-sm text-fg-muted">Doorly rider · {rider.city}</p>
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
      <Link href={backHref as Route} className={buttonClasses("primary", true)}>{backLabel}</Link>
    </div>
  );
}
