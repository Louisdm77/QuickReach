import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { VEHICLE_LABELS, type VehicleType } from "@/modules/fleet";
import { getMyRiderProfile, myDocuments } from "@/modules/fleet/server";
import { getActor, requireSession } from "@/modules/identity/server";
import { getRiderDashboard, HANDED_BACK_HIDDEN_MIN } from "@/modules/logistics/server";
import { pushPublicKey } from "@/modules/notifications/server";
import { getRiderEarnings } from "@/modules/payments/server";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, buttonClasses, Card } from "@/ui";
import { AutoRefresh } from "../_components/action-button";
import { DocumentUpload } from "./_components/document-upload";
import { RiderWork } from "./_components/rider-work";
import { PushToggle } from "../_components/push-toggle";
import { sendTextsSoon } from "../_lib/send-texts";

export const metadata: Metadata = { title: "Rider" };

export default async function RiderPage({ searchParams }: PageProps<"/rider">) {
  sendTextsSoon(); // also retries any texts that failed earlier
  const session = await requireSession("/rider");
  const [profile, query] = await Promise.all([getMyRiderProfile(session.userId), searchParams]);
  if (!profile || profile.status === "offboarded") redirect("/rider/apply");
  const actor = profile.status === "active" ? await getActor() : null;
  const [dashboard, earnings] = actor ? await Promise.all([getRiderDashboard(actor), getRiderEarnings(actor)]) : [null, null];
  const pushKey = actor ? await pushPublicKey().catch(() => null) : null;
  const justDelivered = typeof query.delivered === "string" ? earnings?.completed.find((c) => c.reference === query.delivered) : undefined;
  const vehicle = profile.vehicle;
  const documents = await myDocuments(session.userId);
  const missing = documents.filter((d) => d.kind !== "photo" && d.required && (d.status === "missing" || d.status === "rejected")).length;
  const docList = (
    <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
      {documents.filter((d) => d.kind !== "photo").map((d) => (
        <DocumentUpload key={d.kind} kind={d.kind} label={d.label} status={d.status} reason={d.rejectionReason} required={d.required} />
      ))}
    </ul>
  );

  return (
    <>
      {!profile.photoUrl && <Alert tone="warning" title="Selfie required">Take your rider selfie in <Link href="/account" className="font-semibold underline">Account</Link> before going online or receiving new delivery offers.</Alert>}
      {pushKey && <PushToggle publicKey={pushKey} variant="banner" reason="Hear about new jobs near you straight away, even when Deliverr is closed." />}
      {query.applied && profile.status === "pending_verification" && <Alert tone="success" title="Application sent">Next, upload your documents below.</Alert>}
      {profile.status === "active" && <Alert tone="success" title="You are approved">Your rider account is active. You can now go online and accept delivery jobs.</Alert>}
      {profile.status === "pending_verification" && <AutoRefresh seconds={30} />}
      {query.returned && (
        <Alert tone="success" title="Package returned">
          Thanks for bringing it back. You&apos;re paid for this job as usual.
        </Alert>
      )}
      {query.handed_back && (
        <Alert tone="info" title="Job handed back">
          It&apos;s back on the job list, and other riders have been told, so another rider can take it. It won&apos;t show for you for {HANDED_BACK_HIDDEN_MIN} minutes.
        </Alert>
      )}

      {profile.status === "pending_verification" && (
        <>
          <Card className="flex flex-col gap-3">
            <p className="text-sm font-semibold uppercase tracking-wide text-warning">Waiting for approval</p>
            <h1 className="text-xl font-bold">{missing > 0 ? "Upload your documents" : "We're checking your documents"}</h1>
            <ol className="flex flex-col gap-2 text-sm">
              <Step n={1}>Upload the documents below (a clear photo of each is fine).</Step>
              <Step n={2}>Deliverr checks them and may call you on {profile.phone ? formatPhoneNational(profile.phone) : "your number"}.</Step>
              <Step n={3}>Once approved, you go online here and take jobs.</Step>
            </ol>
          </Card>
          <section className="flex flex-col gap-2" aria-label="Your documents">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-fg-muted">Your documents {missing > 0 ? `(${missing} still needed)` : ""}</h2>
            {docList}
          </section>
        </>
      )}
      {profile.status === "rejected" && (
        <Alert tone="danger" title="Not approved">
          <p>{profile.reviewNote}</p>
          <Link href="/rider/apply" className={`${buttonClasses("secondary")} mt-3`}>
            Fix and apply again
          </Link>
        </Alert>
      )}
      {profile.status === "suspended" && <Alert tone="danger" title="Suspended">Your rider account is paused. Call Deliverr.</Alert>}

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
      {dashboard && <RiderWork dashboard={dashboard} photoReady={Boolean(profile.photoUrl)} />}

      {profile.status === "active" && (
        <details className="rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          <summary className="cursor-pointer font-semibold">Your documents</summary>
          <div className="mt-3">{docList}</div>
        </details>
      )}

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
