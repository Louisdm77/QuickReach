import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { VEHICLE_LABELS, type VehicleType } from "@/modules/fleet";
import { getMyRiderProfile } from "@/modules/fleet/server";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderDashboard } from "@/modules/logistics/server";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, buttonClasses, Card, StatusBadge } from "@/ui";
import { RiderWork } from "./_components/rider-work";

export const metadata: Metadata = { title: "Rider" };

export default async function RiderPage({ searchParams }: PageProps<"/rider">) {
  const session = await requireSession("/rider");
  const [profile, query] = await Promise.all([getMyRiderProfile(session.userId), searchParams]);
  if (!profile) redirect("/rider/apply");
  const actor = profile.status === "active" ? await getActor() : null;
  const dashboard = actor ? await getRiderDashboard(actor) : null;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <Link href="/account" className="text-sm text-primary">
          ← Your account
        </Link>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold">Rider</h1>
          <StatusBadge status={profile.status} />
        </div>
      </header>

      {query.applied && <Alert tone="success" title="Application sent">We&apos;ll call you to arrange your document checks.</Alert>}

      {profile.status === "pending_verification" && (
        <Card className="flex flex-col gap-2 text-sm">
          <h2 className="font-semibold">What happens next</h2>
          <ol className="list-decimal space-y-1 pl-5">
            <li>QuickReach calls you on {profile.phone ? formatPhoneNational(profile.phone) : "your number"}.</li>
            <li>You bring your ID, rider&apos;s permit and vehicle papers for checking.</li>
            <li>Once approved, you can go online and receive delivery jobs here.</li>
          </ol>
        </Card>
      )}
      {profile.status === "rejected" && (
        <Alert tone="danger" title="Not approved">
          <p>{profile.reviewNote}</p>
          <Link href="/rider/apply" className={`${buttonClasses("secondary")} mt-3`}>
            Update and apply again
          </Link>
        </Alert>
      )}
      {dashboard && <RiderWork dashboard={dashboard} />}

      {profile.vehicle && (
        <Card className="flex flex-col gap-1 text-sm">
          <h2 className="font-semibold">Your vehicle</h2>
          <p>{VEHICLE_LABELS[profile.vehicle.type as VehicleType] ?? profile.vehicle.type}</p>
          <p className="text-fg-muted">
            {[profile.vehicle.color, profile.vehicle.make, profile.vehicle.model].filter(Boolean).join(" ")}
            {profile.vehicle.plateNumber ? ` · ${profile.vehicle.plateNumber}` : ""}
          </p>
          <p className="text-fg-muted">City: {profile.city}</p>
        </Card>
      )}
    </main>
  );
}
