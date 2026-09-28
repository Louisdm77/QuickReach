import { SIZE_OPTIONS } from "@/modules/logistics";
import { RELEASE_REASONS, type RiderDashboard, type RiderJob } from "@/modules/logistics/server";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, Card, DeliveryStatusBadge, MapView } from "@/ui";
import { acceptJobAction, arriveAtPickupAction, confirmDropoffAction, confirmPickupAction, declineJobAction, releaseJobAction, setOnlineAction } from "../job-actions";
import { ActionButton, AutoRefresh } from "../../_components/action-button";
import { CodeForm, ReleaseForm } from "./job-forms";
import { LocationReporter } from "./location-reporter";

const sizeLabel = (size: string) => SIZE_OPTIONS.find((o) => o.value === size)?.label ?? size;
const minutesAgo = (d: Date) => Math.max(0, Math.round((Date.now() - d.getTime()) / 60_000));
const reasons = Object.entries(RELEASE_REASONS).map(([value, label]) => ({ value, label }));

/** Server-rendered rider work area: online switch, open jobs, and the current job step by step. */
export function RiderWork({ dashboard }: { dashboard: RiderDashboard }) {
  const { online, activeJob, openJobs, cityOpen, completedToday } = dashboard;
  return (
    <div className="flex flex-col gap-5">
      {(online || activeJob) && <AutoRefresh seconds={activeJob ? 30 : 15} />}
      {(online || activeJob) && <LocationReporter />}

      <Card className={`flex flex-col gap-3 ${online ? "border-success/50 bg-success/5" : ""}`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-lg font-bold">{online ? "You're online" : "You're offline"}</p>
            <p className="text-sm text-fg-muted">
              {online ? "New jobs appear below automatically." : "Go online when you're ready to take deliveries."}
              {completedToday > 0 ? ` Delivered today: ${completedToday}.` : ""}
            </p>
          </div>
          <span className={`h-3 w-3 shrink-0 rounded-full ${online ? "bg-success" : "bg-border"}`} aria-hidden />
        </div>
        {!cityOpen && !online ? (
          <p className="text-sm text-fg-muted">QuickReach deliveries have not opened in your city yet.</p>
        ) : (
          !activeJob && (
            <ActionButton
              action={setOnlineAction}
              hidden={{ online: online ? "0" : "1" }}
              label={online ? "Go offline" : "Go online"}
              pendingLabel={online ? "Going offline..." : "Going online..."}
              variant={online ? "secondary" : "primary"}
            />
          )
        )}
      </Card>

      {activeJob ? <ActiveJob job={activeJob} /> : online && <OpenJobs jobs={openJobs} />}
    </div>
  );
}

function OpenJobs({ jobs }: { jobs: RiderDashboard["openJobs"] }) {
  if (jobs.length === 0) {
    return (
      <Card className="text-sm text-fg-muted">
        <p>No jobs waiting right now. Keep this page open; new jobs show up here.</p>
      </Card>
    );
  }
  return (
    <section className="flex flex-col gap-3" aria-labelledby="open-jobs">
      <h2 id="open-jobs" className="font-semibold">
        Jobs waiting ({jobs.length})
      </h2>
      {jobs.map((j) => (
        <Card key={j.reference} className="flex flex-col gap-3 text-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">
                {j.pickupArea} → {j.dropoffArea}
              </p>
              <p className="text-fg-muted">
                {j.businessName}
                {j.pickupLandmark ? ` · ${j.pickupLandmark}` : ""}
              </p>
            </div>
            <p className="text-base font-bold tabular-nums">{format(fromDto(j.pay))}</p>
          </div>
          <p className="text-fg-muted">
            {j.tripKm ? `About ${j.tripKm} km trip · ` : ""}
            {sizeLabel(j.sizeClass)}
            {j.priority === "express" ? " · Express" : ""} · {minutesAgo(j.waitingSince) < 1 ? "just now" : `waiting ${minutesAgo(j.waitingSince)} min`}
          </p>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <ActionButton action={acceptJobAction} hidden={{ reference: j.reference }} label="Accept job" pendingLabel="Accepting..." />
            <ActionButton action={declineJobAction} hidden={{ reference: j.reference }} label="Not for me" pendingLabel="Hiding..." variant="secondary" />
          </div>
        </Card>
      ))}
      <p className="text-xs text-fg-muted">The amount on each job is what you earn. See your Earnings tab for totals.</p>
    </section>
  );
}

function StopCard({ title, stop, showNote }: { title: string; stop: RiderJob["pickup"]; showNote?: string | null }) {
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
      <div className="mt-1 flex flex-wrap gap-2">
        <a className="inline-flex min-h-11 items-center rounded-[var(--radius-md)] border border-border px-4 font-semibold" href={`tel:${stop.phone}`}>
          Call {formatPhoneNational(stop.phone)}
        </a>
        <a className="inline-flex min-h-11 items-center rounded-[var(--radius-md)] border border-border px-4 font-semibold" href={directions} target="_blank" rel="noopener noreferrer">
          Directions
        </a>
      </div>
    </Card>
  );
}

function ActiveJob({ job }: { job: RiderJob }) {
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

      {collecting ? (
        <>
          <p className="text-lg font-bold">Step 1 of 2: collect the package</p>
          <StopCard title="Pick up from" stop={job.pickup} />
          <MapView
            center={{ latitude: job.pickup.latitude, longitude: job.pickup.longitude }}
            markers={[
              { latitude: job.pickup.latitude, longitude: job.pickup.longitude, label: "Pickup", tone: "pickup" },
              { latitude: job.dropoff.latitude, longitude: job.dropoff.longitude, label: "Drop-off", tone: "dropoff" },
            ]}
            fit
            label="Map of pickup and drop-off"
            className="h-56"
          />
          {job.status === "assigned" && (
            <ActionButton action={arriveAtPickupAction} hidden={{ reference: job.reference }} label="I've arrived at pickup" pendingLabel="Saving..." variant="secondary" />
          )}
          {locked ? (
            <Alert tone="danger" title="Job locked">
              Too many wrong codes. Call QuickReach to continue.
            </Alert>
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
          <StopCard title="Deliver to" stop={job.dropoff} showNote={job.packageDescription} />
          <MapView
            center={{ latitude: job.pickup.latitude, longitude: job.pickup.longitude }}
            markers={[
              { latitude: job.pickup.latitude, longitude: job.pickup.longitude, label: "Pickup", tone: "pickup" },
              { latitude: job.dropoff.latitude, longitude: job.dropoff.longitude, label: "Drop-off", tone: "dropoff" },
            ]}
            fit
            label="Map of pickup and drop-off"
            className="h-56"
          />
          {locked ? (
            <Alert tone="danger" title="Job locked">
              Too many wrong codes. Keep the package safe and call QuickReach.
            </Alert>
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
          <p className="text-sm text-fg-muted">Can&apos;t reach the customer? Call them, then call the business. If you still can&apos;t deliver, call QuickReach before leaving.</p>
        </>
      )}
    </section>
  );
}
