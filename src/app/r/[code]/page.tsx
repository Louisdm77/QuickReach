import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VEHICLE_LABELS, type VehicleType } from "@/modules/fleet";
import { getPublicRider } from "@/modules/fleet/server";
import { riderRating } from "@/modules/reviews/server";
import { Alert, Card } from "@/ui";
import { PublicFrame, VerifiedBadge } from "../../_components/public-frame";
import { RatingBadge } from "../../_components/stars";

export const metadata: Metadata = { title: "QuickReach rider", robots: { index: false } };

const SINCE = new Intl.DateTimeFormat("en-NG", { month: "long", year: "numeric", timeZone: "Africa/Lagos" });

/**
 * A rider's public card (from their link or QR code): check that the person
 * at your door is a real, active QuickReach rider. First name only; no phone.
 */
export default async function RiderProfilePage({ params }: PageProps<"/r/[code]">) {
  const { code } = await params;
  const rider = await getPublicRider(code);
  if (!rider) notFound();
  const rating = await riderRating(rider.driverId);
  return (
    <PublicFrame>
      <Card className="flex flex-col items-center gap-3 text-center">
        <span className="flex h-20 w-20 items-center justify-center rounded-full bg-accent font-display text-4xl font-extrabold text-accent-fg" aria-hidden>
          {rider.firstName.slice(0, 1)}
        </span>
        <h1 className="text-3xl">{rider.firstName}</h1>
        <p className="text-fg-muted">QuickReach rider · {rider.city}</p>
        <VerifiedBadge yes={rider.active} label={rider.active ? "Active QuickReach rider" : "Not an active QuickReach rider"} />
        <RatingBadge average={rating.average} count={rating.count} />
      </Card>
      {!rider.active && (
        <Alert tone="danger" title="Be careful">
          This rider can&apos;t take QuickReach jobs right now. Don&apos;t hand over a package unless the delivery shows in your QuickReach app.
        </Alert>
      )}
      <Card className="flex flex-col gap-2 text-sm">
        {rider.vehicle && (
          <Row label="Vehicle" value={[rider.vehicle.color, rider.vehicle.make, VEHICLE_LABELS[rider.vehicle.type as VehicleType] ?? rider.vehicle.type].filter(Boolean).join(" ")} />
        )}
        {rider.vehicle?.plateNumber && <Row label="Plate number" value={rider.vehicle.plateNumber} />}
        <Row label="Deliveries completed" value={String(rider.deliveries)} />
        <Row label="Rider since" value={SINCE.format(rider.since)} />
      </Card>
      <p className="text-center text-sm text-fg-muted">Check the plate number matches the vehicle. Only give your delivery code once you have your package.</p>
    </PublicFrame>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-fg-muted">{label}</span>
      <span className="font-bold">{value}</span>
    </div>
  );
}
