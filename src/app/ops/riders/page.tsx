import type { Metadata } from "next";
import { VEHICLE_LABELS, type VehicleType } from "@/modules/fleet";
import { listRiderApplications } from "@/modules/fleet/server";
import { getActor } from "@/modules/identity/server";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, Card, StatusBadge } from "@/ui";
import { reviewRiderAction } from "../actions";
import { QueueTabs } from "../_components/queue-tabs";
import { ReviewForm } from "../_components/review-form";

export const metadata: Metadata = { title: "Riders" };

const dateTime = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

export default async function OpsRidersPage({ searchParams }: PageProps<"/ops/riders">) {
  const actor = await getActor();
  if (!actor) return null;
  const view = (await searchParams).view === "reviewed" ? "reviewed" : "pending";

  let applications;
  try {
    applications = await listRiderApplications(actor, view === "pending" ? "pending_verification" : "reviewed");
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include checking riders.</Alert>;
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">Riders</h1>
        <p className="text-sm text-fg-muted">
          Meet each rider and check their ID, rider&apos;s permit and vehicle papers before approving. Only approved riders can receive jobs.
        </p>
        <QueueTabs base="/ops/riders" view={view} pendingCount={view === "pending" ? applications.length : null} />
      </div>

      {applications.length === 0 && (
        <p className="text-sm text-fg-muted">{view === "pending" ? "No riders are waiting for review." : "No riders reviewed yet."}</p>
      )}

      <ul className="grid gap-4 md:grid-cols-2">
        {applications.map((r) => (
          <li key={r.id}>
            <Card className="flex h-full flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">{r.name}</h2>
                  <p className="text-sm text-fg-muted">{r.city}</p>
                </div>
                <StatusBadge status={r.status} />
              </div>
              <dl className="grid gap-1 text-sm">
                <div className="flex gap-2">
                  <dt className="text-fg-muted">Phone:</dt>
                  <dd>{r.phone ? <a className="text-primary" href={`tel:${r.phone}`}>{formatPhoneNational(r.phone)}</a> : "Not given"}</dd>
                </div>
                {r.email && (
                  <div className="flex gap-2">
                    <dt className="text-fg-muted">Email:</dt>
                    <dd>{r.email}</dd>
                  </div>
                )}
                <div className="flex gap-2">
                  <dt className="text-fg-muted">Vehicle:</dt>
                  <dd>
                    {r.vehicleType ? (VEHICLE_LABELS[r.vehicleType as VehicleType] ?? r.vehicleType) : "None"}
                    {r.plateNumber ? ` · ${r.plateNumber}` : ""}
                    {r.vehicleDescription ? ` · ${r.vehicleDescription}` : ""}
                  </dd>
                </div>
                {r.submittedAt && (
                  <div className="flex gap-2">
                    <dt className="text-fg-muted">Applied:</dt>
                    <dd>{dateTime.format(r.submittedAt)}</dd>
                  </div>
                )}
              </dl>
              {r.reviewNote && <p className="text-sm"><span className="text-fg-muted">Note: </span>{r.reviewNote}</p>}
              {r.status === "pending_verification" && <ReviewForm action={reviewRiderAction.bind(null, r.id)} requireInPersonCheck />}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
