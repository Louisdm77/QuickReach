import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { VEHICLE_LABELS, type VehicleType } from "@/modules/fleet";
import { getMyRiderProfile } from "@/modules/fleet/server";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderDashboard } from "@/modules/logistics/server";
import { getRiderEarnings } from "@/modules/payments/server";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, buttonClasses, Card } from "@/ui";
import { RiderWork } from "./_components/rider-work";

export const metadata: Metadata = { title: "Rider" };

export default async function RiderPage({ searchParams }: PageProps<"/rider">) {
  const session = await requireSession("/rider");
  const [profile, query] = await Promise.all([getMyRiderProfile(session.userId), searchParams]);
  if (!profile || profile.status === "offboarded") redirect("/rider/apply");
  const actor = profile.status === "active" ? await getActor() : null;
  const [dashboard, earnings] = actor ? await Promise.all([getRiderDashboard(actor), getRiderEarnings(actor)]) : [null, null];
  const justDelivered = typeof query.delivered === "string" ? earnings?.completed.find((c) => c.reference === query.delivered) : undefined;
  const vehicle = profile.vehicle;

  return (
    <>
      {query.applied && <Alert tone="success" title="Application sent">We&apos;ll call you to arrange your document check.</Alert>}

      {profile.status === "pending_verification" && (
        <Card className="flex flex-col gap-3">
          <p className="text-sm font-semibold uppercase tracking-wide text-warning">Waiting for approval</p>
          <h1 className="text-xl font-bold">We&apos;ll call you soon</h1>
          <ol className="flex flex-col gap-2 text-sm">
            <Step n={1}>QuickReach calls you on {profile.phone ? formatPhoneNational(profile.phone) : "your number"}.</Step>
            <Step n={2}>You show your ID, rider&apos;s permit and motorcycle papers.</Step>
            <Step n={3}>Once approved, you go online here and take jobs.</Step>
          </ol>
        </Card>
      )}
      {profile.status === "rejected" && (
        <Alert tone="danger" title="Not approved">
          <p>{profile.reviewNote}</p>
          <Link href="/rider/apply" className={`${buttonClasses("secondary")} mt-3`}>
            Fix and apply again
          </Link>
        </Alert>
      )}
      {profile.status === "suspended" && <Alert tone="danger" title="Suspended">Your rider account is paused. Call QuickReach.</Alert>}

      {justDelivered && (
        <Card className="flex flex-col items-center gap-1 border-success/50 bg-success/5 text-center">
          <p className="text-3xl" aria-hidden>
            ✓
          </p>
          <p className="text-lg font-bold">Delivered. Well done!</p>
          <p>
            You earned <strong>{format(fromDto(justDelivered.pay))}</strong> for this job.
          </p>
        </Card>
      )}
      {earnings && (
        <Link href="/rider/earnings" className="flex items-center justify-between rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          <span className="flex flex-col">
            <span className="text-sm text-fg-muted">Earned today</span>
            <span className="text-xl font-bold tabular-nums">{format(fromDto(earnings.today))}</span>
          </span>
          <span className="text-sm font-semibold text-primary">Earnings →</span>
        </Link>
      )}
      {dashboard && <RiderWork dashboard={dashboard} />}

      {vehicle && (
        <p className="text-center text-xs text-fg-muted">
          {VEHICLE_LABELS[vehicle.type as VehicleType] ?? vehicle.type}
          {vehicle.plateNumber ? ` · ${vehicle.plateNumber}` : ""} · {profile.city}
        </p>
      )}
    </>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface text-xs font-bold">{n}</span>
      <span>{children}</span>
    </li>
  );
}
