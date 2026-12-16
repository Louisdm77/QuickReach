import Link from "next/link";
import { MISSED_REASONS, SIZE_OPTIONS } from "@/modules/logistics";
import { RELEASE_REASONS, type RiderDashboard, type RiderJob } from "@/modules/logistics/server";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, buttonClasses, Card, DeliveryStatusBadge, MapView } from "@/ui";
import {
  acceptJobAction,
  arriveAtPickupAction,
  markRiderOnWayAction,
  confirmDropoffAction,
  requestFreshVerificationCodeAction,
  confirmPickupAction,
  confirmReturnAction,
  declineJobAction,
  releaseJobAction,
  reportCantDeliverAction,
  setOnlineAction,
  startReturnAction,
} from "../job-actions";
import { ActionButton, AutoRefresh, SecondsLeft } from "../../_components/action-button";
import { EmptyBox } from "../../_components/illustrations";
import { CancelledNotice } from "./cancelled-notice";
import { CantDeliverForm, CodeForm, ReleaseForm } from "./job-forms";
import { LocationReporter } from "./location-reporter";
import { DeliveryChat } from "@/app/_components/delivery-chat";
import { DeliveryVoiceCall } from "@/app/_components/delivery-voice-call-provider";

const missedReasons = Object.entries(MISSED_REASONS).map(([value, label]) => ({ value, label }));
const TIME = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Africa/Lagos" });

const sizeLabel = (size: string) => SIZE_OPTIONS.find((o) => o.value === size)?.label ?? size;
const minutesAgo = (d: Date) => Math.max(0, Math.round((Date.now() - d.getTime()) / 60_000));
const reasons = Object.entries(RELEASE_REASONS).map(([value, label]) => ({ value, label }));

/** Server-rendered rider work area: online switch, open jobs, and the current job step by step. */
export function RiderWork({ dashboard, photoReady }: { dashboard: RiderDashboard; photoReady: boolean }) {
  const { online, activeJob, openJobs, cityOpen, completedToday, cancelledJob } = dashboard;
  return (
    <div className="flex flex-col gap-5">
      {cancelledJob && cancelledJob.reference !== activeJob?.reference && <CancelledNotice {...cancelledJob} />}
      {/* Online and free: job offers last half a minute, so look for them often. */}
      {(online || activeJob) && <AutoRefresh seconds={activeJob ? 30 : 6} />}
      {(online || activeJob) && <LocationReporter />}

      <section
        className={`flex flex-col gap-3 rounded-[var(--radius-lg)] p-4 ${online ? "bg-brand text-primary-fg" : "border border-border bg-bg"}`}
        aria-label="Your status"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-display text-xl font-extrabold">
              <span className="relative flex h-3 w-3 shrink-0" aria-hidden>
                {online && <span className="absolute inset-0 animate-ping rounded-full bg-accent opacity-70" />}
                <span className={`relative h-3 w-3 rounded-full ${online ? "bg-accent" : "bg-border"}`} />
              </span>
              {online ? "You're online" : "You're offline"}
            </p>
            <p className={`text-xs ${online ? "opacity-90" : "text-fg-muted"}`}>
              {online ? "Nearby jobs come to you first. Keep location on." : "Go online when you're ready to take deliveries."}
            </p>
          </div>
          {photoReady && (cityOpen || online) && !activeJob && (
            <div className="shrink-0">
              <ActionButton
                action={setOnlineAction}
                hidden={{ online: online ? "0" : "1" }}
                label={online ? "Go offline" : "Go online"}
                pendingLabel={online ? "Going offline..." : "Going online..."}
                variant={online ? "secondary" : "accent"}
                fullWidth={false}
              />
            </div>
          )}
        </div>
        {completedToday > 0 && (
          <p className={`w-fit rounded-full px-3 py-1 text-sm font-bold ${online ? "bg-primary-fg/15" : "bg-surface"}`}>
            Delivered today: {completedToday}
          </p>
        )}
        {!photoReady ? (
          <>
            <p className="rounded-[var(--radius-md)] bg-warning/15 p-3 text-sm font-semibold">Take your rider selfie in Account before you can go online and receive new jobs. <Link href="/account" className="underline">Open Account</Link></p>
            {online && (
              <ActionButton action={setOnlineAction} hidden={{ online: "0" }} label="Go offline" pendingLabel="Going offline..." variant="secondary" />
            )}
          </>
        ) : (
          !cityOpen && !online && <p className="text-sm text-fg-muted">Deliverr deliveries have not opened in your city yet.</p>
        )}
      </section>

      {activeJob ? <ActiveJob job={activeJob} /> : photoReady && online ? <OpenJobs jobs={openJobs} /> : null}
    </div>
  );
}

function OpenJobs({ jobs }: { jobs: RiderDashboard["openJobs"] }) {
  if (jobs.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-8 text-center text-sm text-fg-muted">
        <EmptyBox />
        <p>No jobs right now. Keep this page open: when a pickup is close to you, the job comes to you here first.</p>
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-3" aria-labelledby="open-jobs">
      <h2 id="open-jobs" className="text-xl font-extrabold">
        {jobs.some((j) => j.offer) ? "Job for you" : `Jobs waiting (${jobs.length})`}
      </h2>
      {jobs.map((j) => (
        <article key={j.reference} className={`flex flex-col gap-4 rounded-[var(--radius-lg)] bg-bg p-4 text-sm ${j.requestedUntil ? "border-2 border-accent" : "border border-border"}`}>
          {j.requestedUntil && j.offer === "chosen" && (
            <p className="w-fit rounded-full bg-accent px-3 py-1 text-xs font-extrabold text-accent-fg">You were chosen for this job · accept by {TIME.format(j.requestedUntil)}</p>
          )}
          {j.requestedUntil && j.offer === "nearest" && (
            <p className="w-fit rounded-full bg-accent px-3 py-1 text-xs font-extrabold text-accent-fg">
              You&apos;re close to this pickup · accept within <SecondsLeft until={j.requestedUntil} />
            </p>
          )}
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-2">
              <span className="flex items-center gap-2.5">
                <span className="h-3 w-3 shrink-0 rounded-full bg-primary ring-4 ring-primary-soft" aria-hidden />
                <span className="truncate font-bold">{j.pickupArea}</span>
              </span>
              <span className="flex items-center gap-2.5">
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 fill-danger" aria-hidden>
                  <path d="M12 22s-7-6.3-7-12a7 7 0 0 1 14 0c0 5.7-7 12-7 12Z" />
                </svg>
                <span className="truncate font-bold">{j.dropoffArea}</span>
              </span>
            </div>
            <div className="flex shrink-0 flex-col items-end">
              <span className="text-xs text-fg-muted">You earn</span>
              <span className="font-display text-2xl font-extrabold tabular-nums">{format(fromDto(j.pay))}</span>
            </div>
          </div>
          <p className="text-fg-muted">
            {j.businessName}
            {j.pickupLandmark ? ` · ${j.pickupLandmark}` : ""}
            <br />
            {j.tripKm ? `About ${j.tripKm} km · ` : ""}
            {sizeLabel(j.sizeClass)}
            {j.priority === "express" ? " · Express" : ""} · {minutesAgo(j.waitingSince) < 1 ? "just now" : `waiting ${minutesAgo(j.waitingSince)} min`}
          </p>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <ActionButton action={acceptJobAction} hidden={{ reference: j.reference }} label="Accept job" pendingLabel="Accepting..." />
            <ActionButton action={declineJobAction} hidden={{ reference: j.reference }} label={j.requestedUntil ? "Say no" : "Not for me"} pendingLabel="Saving..." variant="secondary" />
          </div>
        </article>
      ))}
      <p className="text-xs text-fg-muted">The amount on each job is what you earn. See your Earnings tab for totals.</p>
    </section>
  );
}

function StopCard({ title, stop, showNote, children }: { title: string; stop: RiderJob["pickup"]; showNote?: string | null; children?: React.ReactNode }) {
  const directions = `https://www.google.com/maps/dir/?api=1&destination=${stop.latitude},${stop.longitude}&travelmode=driving`;
  return (
    <Card className="flex flex-col gap-2 text-sm">
      <p className="text-fg-muted">{title}</p>
      <p className="text-base font-semibold">{stop.name}</p>
      <p>
        {stop.line1}
        {stop.area ? `, ${stop.area}` : ""}
      </p>
      {stop.landmark && <p>Landmark: {stop.landmark}</p>}
      {stop.instructions && <p>Note: {stop.instructions}</p>}
      {showNote && <p>Package: {showNote}</p>}
      {children}
      <div className="mt-1 flex flex-wrap gap-2">
        <a className={buttonClasses("primary")} href={`tel:${stop.phone}`}>
          Call {formatPhoneNational(stop.phone)}
        </a>
        <a className={buttonClasses("secondary")} href={directions} target="_blank" rel="noopener noreferrer">
          Directions
        </a>
      </div>
    </Card>
  );
}

function ActiveJob({ job }: { job: RiderJob }) {
  if (job.status === "returning") return <ReturningJob job={job} />;
  const collecting = job.status === "assigned" || job.status === "at_pickup";
  const locked = job.codeAttemptsLeft <= 0;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="current-job">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="current-job" className="font-semibold">
          Current job {job.reference}
        </h2>
        <DeliveryStatusBadge status={job.status} />
      </div>
      <p className="text-sm text-fg-muted">
        {job.businessName} · {sizeLabel(job.sizeClass)}
        {job.priority === "express" ? " · Express" : ""}
        {job.tripKm ? ` · about ${job.tripKm} km` : ""} · you earn {format(fromDto(job.pay))}
      </p>

      <DeliveryChat reference={job.reference} />
      <DeliveryVoiceCall reference={job.reference} />

      {collecting ? (
        <>
          <p className="text-lg font-bold">Step 1 of 2: collect the package</p>
          <StopCard title="Pick up from" stop={job.pickup}>
            <MapView
              center={{ latitude: job.pickup.latitude, longitude: job.pickup.longitude }}
              markers={[
                { latitude: job.pickup.latitude, longitude: job.pickup.longitude, label: "Pickup", tone: "pickup" },
                { latitude: job.dropoff.latitude, longitude: job.dropoff.longitude, label: "Drop-off", tone: "dropoff" },
              ]}
              fit
              label="Map of pickup and drop-off"
              className="h-48"
            />
          </StopCard>
          {job.status === "assigned" && (
            <>
              <Card className="flex flex-col gap-2">
                <p className="font-semibold">{job.onWayAt ? "You're on your way" : "Head to the pickup"}</p>
                <p className="text-sm text-fg-muted">Confirm that you&apos;re travelling so the customer knows you&apos;re coming. Arrival confirmation does not depend on GPS accuracy.</p>
                {!job.onWayAt && <ActionButton action={markRiderOnWayAction} hidden={{ reference: job.reference }} label="I'm on my way" pendingLabel="Updating customer..." />}
                <p className="text-xs text-fg-muted">Please confirm arrival by {TIME.format(job.arrivalDeadlineAt)}. The job may be reassigned if you don&apos;t arrive within 10 minutes of accepting.</p>
              </Card>
              <ActionButton action={arriveAtPickupAction} hidden={{ reference: job.reference }} label="I've arrived at pickup" pendingLabel="Saving..." variant="secondary" />
            </>
          )}
          {job.status !== "at_pickup" ? (
            <Alert tone="info">The pickup code will open when you tap &quot;I&apos;ve arrived at pickup&quot;.</Alert>
          ) : locked ? (
            <div className="flex flex-col gap-3">
              <Alert tone="danger" title="Pickup code locked">
                Too many incorrect codes were entered. Keep the package safe. You can request a replacement pickup code for the business here.
              </Alert>
              <ActionButton
                action={requestFreshVerificationCodeAction}
                hidden={{ reference: job.reference }}
                label="Send a replacement pickup code to the business"
                pendingLabel="Requesting replacement code..."
                variant="accent"
              />
            </div>
          ) : (
            <Card>
              <CodeForm
                action={confirmPickupAction}
                reference={job.reference}
                label="Pickup code"
                hint="Ask the business for their 4-digit pickup code when they hand you the package."
                button="Confirm pickup"
              />
            </Card>
          )}
          <ReleaseForm action={releaseJobAction} reference={job.reference} reasons={reasons} />
        </>
      ) : (
        <>
          <p className="text-lg font-bold">Step 2 of 2: deliver to the customer</p>
          <StopCard title="Deliver to" stop={job.dropoff} showNote={job.packageDescription}>
            <MapView
              center={{ latitude: job.pickup.latitude, longitude: job.pickup.longitude }}
              markers={[
                { latitude: job.pickup.latitude, longitude: job.pickup.longitude, label: "Pickup", tone: "pickup" },
                { latitude: job.dropoff.latitude, longitude: job.dropoff.longitude, label: "Drop-off", tone: "dropoff" },
              ]}
              fit
              label="Map of pickup and drop-off"
              className="h-48"
            />
          </StopCard>
          {locked ? (
            <div className="flex flex-col gap-3">
              <Alert tone="danger" title="Delivery code locked">
                Too many incorrect codes were entered. Keep the package safe. You can request a replacement code for the customer here.
              </Alert>
              <ActionButton
                action={requestFreshVerificationCodeAction}
                hidden={{ reference: job.reference }}
                label="Send a replacement code to the customer"
                pendingLabel="Requesting replacement code..."
                variant="accent"
              />
            </div>
          ) : (
            <Card>
              <CodeForm
                action={confirmDropoffAction}
                reference={job.reference}
                label="Delivery code"
                hint="Ask the customer for their 4-digit delivery code, then hand over the package."
                button="Confirm delivery"
              />
            </Card>
          )}
          {job.status === "failed" && job.missed ? (
            <WaitingForReceiver job={job} />
          ) : (
            <>
              <p className="text-sm text-fg-muted">Can&apos;t reach the customer? Call them at least twice first.</p>
              <CantDeliverForm action={reportCantDeliverAction} reference={job.reference} reasons={missedReasons} />
            </>
          )}
        </>
      )}
    </section>
  );
}

/** The receiver didn't come: wait (they can still give the delivery code above), then take it back. */
function WaitingForReceiver({ job }: { job: RiderJob }) {
  const missed = job.missed!;
  return (
    <Card className="flex flex-col gap-3 border-warning">
      <p className="font-bold">Waiting for the receiver</p>
      <p className="text-sm text-fg-muted">
        {missed.reason}. We&apos;ve told the sender. If the receiver comes, take their delivery code above as usual.
      </p>
      {missed.canReturnNow ? (
        <ActionButton action={startReturnAction} hidden={{ reference: job.reference }} label="Take the package back" pendingLabel="Saving..." variant="secondary" />
      ) : (
        <p className="text-sm font-bold">You can take it back from {TIME.format(missed.returnAt)} if nobody comes.</p>
      )}
    </Card>
  );
}

/** Bringing an undelivered package back to where it was collected. */
function ReturningJob({ job }: { job: RiderJob }) {
  const locked = job.codeAttemptsLeft <= 0;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="current-job">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="current-job" className="font-semibold">
          Current job {job.reference}
        </h2>
        <DeliveryStatusBadge status={job.status} />
      </div>
      <DeliveryVoiceCall reference={job.reference} />
      <p className="text-lg font-bold">Take the package back</p>
      <p className="text-sm text-fg-muted">
        It couldn&apos;t be delivered ({job.missed?.reason.toLowerCase() ?? "nobody to receive it"}). Bring it back to where you collected it. You&apos;re
        paid {format(fromDto(job.pay))} once it&apos;s back.
      </p>
      <StopCard title="Return to" stop={job.pickup}>
        <MapView
          center={{ latitude: job.pickup.latitude, longitude: job.pickup.longitude }}
          markers={[{ latitude: job.pickup.latitude, longitude: job.pickup.longitude, label: "Pickup", tone: "pickup" }]}
          label="Map of where to take the package back"
          className="h-44"
        />
      </StopCard>
      {locked ? (
        <div className="flex flex-col gap-3">
          <Alert tone="danger" title="Return code locked">
            Too many incorrect codes were entered. Keep the package safe. You can request a replacement pickup code here.
          </Alert>
          <ActionButton
            action={requestFreshVerificationCodeAction}
            hidden={{ reference: job.reference }}
            label="Send a replacement pickup code"
            pendingLabel="Requesting replacement code..."
            variant="accent"
          />
        </div>
      ) : (
        <Card>
          <CodeForm
            action={confirmReturnAction}
            reference={job.reference}
            label="Pickup code"
            hint="Hand the package back and ask for the same 4-digit pickup code they gave you before."
            button="Confirm it's back"
          />
        </Card>
      )}
    </section>
  );
}
