import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTrackingView } from "@/modules/logistics/server";
import { Card, DeliveryProgress, deliveryStatusLabel, Logo, type MapMarker, MapView } from "@/ui";
import { AutoRefresh } from "../../_components/action-button";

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
  failed: "The rider couldn't complete the delivery",
  returning: "Your package is being returned to the seller",
  returned: "Your package was returned to the seller",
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
        <div className="mx-auto flex w-full max-w-xl items-center px-4 py-3">
          <Logo />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 py-6">
        <div className="flex flex-col gap-2">
          <p className="text-sm text-fg-muted">From {t.businessName}</p>
          <h1 className="text-2xl font-bold">{HEADLINE[t.status] ?? deliveryStatusLabel(t.status)}</h1>
          <DeliveryProgress status={t.status} />
        </div>

        {t.archived ? (
          <Card className="text-sm text-fg-muted">This delivery finished {t.deliveredAt ? `on ${dateTime.format(t.deliveredAt)}` : "a while ago"}.</Card>
        ) : (
          <>
            {t.rider && (
              <Card className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm text-fg-muted">Your rider</p>
                  <p className="text-lg font-bold">{t.rider.firstName}</p>
                  {t.rider.vehicle && <p className="text-sm text-fg-muted">{t.rider.vehicle}</p>}
                </div>
                <p className="text-right text-sm text-fg-muted">
                  {t.riderPosition ? `Location updated ${time.format(t.riderPosition.updatedAt)}` : "Live location not available right now"}
                </p>
              </Card>
            )}
            {t.status !== "delivered" && t.status !== "cancelled" && (
              <MapView center={t.riderPosition ?? t.dropoff} markers={markers} fit label="Map showing your delivery" className="h-80" />
            )}
            {t.status === "delivered" && t.deliveredAt && <Card className="text-center font-semibold">Delivered at {time.format(t.deliveredAt)}. Enjoy!</Card>}
            {["assigned", "at_pickup", "picked_up", "in_transit"].includes(t.status) && (
              <Card className="text-sm">
                <p className="font-semibold">When the rider arrives</p>
                <p className="text-fg-muted">Give them the 4-digit delivery code {t.businessName} sent you. Only give it once you have your package.</p>
              </Card>
            )}
            <p className="text-xs text-fg-muted">Delivering to {t.dropoff.area}. This page updates by itself.</p>
          </>
        )}
      </main>
    </div>
  );
}
