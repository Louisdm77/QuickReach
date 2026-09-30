import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTrackingView } from "@/modules/logistics/server";
import { deliveryStatusLabel, Logo, type MapMarker } from "@/ui";
import { AutoRefresh } from "../../_components/action-button";
import { CodeBox, RiderCard, TrackingHeadline, TrackingMap, TrackingPanel, TrackingSteps } from "../../_components/tracking-parts";

// A private link: never indexed, never cached.
export const metadata: Metadata = { title: "Track your delivery", robots: { index: false, follow: false } };

const time = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const dateTime = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

const HEADLINE: Partial<Record<string, string>> = {
  pending: "Your delivery is being prepared",
  searching_for_driver: "Finding a rider for your delivery",
  assigned: "A rider is on the way to collect your package",
  at_pickup: "Your rider is collecting your package",
  picked_up: "Your package is on its way",
  in_transit: "Your package is on its way",
  delivered: "Delivered",
  cancelled: "This delivery was cancelled",
  failed: "Your rider is here but can't reach you",
  returning: "Your package is going back to the sender",
  returned: "Your package went back to the sender",
};

/** Public tracking page for the customer. The secret link is the only key. */
export default async function TrackingPage({ params }: PageProps<"/t/[token]">) {
  const { token } = await params;
  const t = await getTrackingView(token);
  if (!t) notFound();
  const live = !["delivered", "cancelled", "returned", "dispute_resolved"].includes(t.status);
  const markers: MapMarker[] = [
    { ...t.pickup, label: t.businessName, tone: "pickup" },
    { latitude: t.dropoff.latitude, longitude: t.dropoff.longitude, label: "You", tone: "dropoff" },
    ...(t.riderPosition ? [{ latitude: t.riderPosition.latitude, longitude: t.riderPosition.longitude, label: "Rider", tone: "rider" as const }] : []),
  ];

  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface">
      {live && <AutoRefresh seconds={15} />}
      <header className="border-b border-border bg-bg">
        <div className="mx-auto flex w-full max-w-xl items-center px-4 py-2.5">
          <Logo />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 pb-8 pt-5">
        {t.archived ? (
          <>
            <TrackingHeadline kicker={`From ${t.businessName}`}>{HEADLINE[t.status] ?? deliveryStatusLabel(t.status)}</TrackingHeadline>
            <p className="text-fg-muted">This delivery finished {t.deliveredAt ? `on ${dateTime.format(t.deliveredAt)}` : "a while ago"}.</p>
          </>
        ) : (
          <>
            {t.status !== "delivered" && t.status !== "cancelled" && <TrackingMap markers={markers} label="Map showing your delivery" />}
            <Wrap panel={t.status !== "delivered" && t.status !== "cancelled"}>
              <TrackingHeadline kicker={`From ${t.businessName}`}>{HEADLINE[t.status] ?? deliveryStatusLabel(t.status)}</TrackingHeadline>
              <TrackingSteps status={t.status} />
              {t.rider && (
                <RiderCard
                  name={t.rider.firstName}
                  vehicle={t.rider.vehicle}
                  phone={t.rider.phone}
                  note={t.riderPosition ? `Location updated ${time.format(t.riderPosition.updatedAt)}` : "Live location not available right now"}
                />
              )}
              {t.status === "delivered" && t.deliveredAt && (
                <div className="rounded-[var(--radius-lg)] bg-primary-soft p-5 text-center font-display text-xl font-extrabold">Delivered at {time.format(t.deliveredAt)}. Enjoy!</div>
              )}
              {t.rider && (
                <a href="/scan" className="text-center text-sm font-bold text-primary">
                  Check your rider: scan the QR code on their phone
                </a>
              )}
              {t.status === "failed" && (
                <div className="rounded-[var(--radius-lg)] border-2 border-warning bg-bg p-4 text-sm">
                  <p className="font-bold">Please call your rider now</p>
                  <p>They&apos;re at your address with your package. If nobody comes in about 10 minutes, it goes back to the sender.</p>
                </div>
              )}
              {t.deliveryCode && (
                <CodeBox label="Your delivery code" hint="Give it to the rider only once you have your package" code={t.deliveryCode} />
              )}
              <p className="text-xs text-fg-muted">Delivering to {t.dropoff.area}. This page updates by itself.</p>
            </Wrap>
          </>
        )}
      </main>
    </div>
  );
}

function Wrap({ panel, children }: { panel: boolean; children: React.ReactNode }) {
  return panel ? <TrackingPanel>{children}</TrackingPanel> : <div className="flex flex-col gap-4">{children}</div>;
}
