import type { Metadata } from "next";
import Image from "next/image";
import { VEHICLE_LABELS, type VehicleType } from "@/modules/fleet";
import { listRiderApplications, listRiderDocuments } from "@/modules/fleet/server";
import { getActor } from "@/modules/identity/server";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, Card, StatusBadge } from "@/ui";
import { reviewRiderAction } from "../actions";
import { chooseTab, CountTabs } from "../_components/queue-tabs";
import { DocumentReview } from "../_components/document-review";
import { ReviewForm } from "../_components/review-form";
import { ListSearch, PauseForm } from "../_components/pause-form";
import { setRiderPausedAction } from "../pause-actions";

export const metadata: Metadata = { title: "Riders" };

const dateTime = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

export default async function OpsRidersPage({ searchParams }: PageProps<"/ops/riders">) {
  const actor = await getActor();
  if (!actor) return null;
  const params = await searchParams;
  const picked = params.view;
  const q = typeof params.q === "string" ? params.q.trim() : "";

  let lists;
  try {
    const [pending, reviewed, paused] = await Promise.all([
      listRiderApplications(actor, "pending_verification", q),
      listRiderApplications(actor, "reviewed", q),
      listRiderApplications(actor, "paused", q),
    ]);
    lists = { pending, reviewed, paused };
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include checking riders.</Alert>;
  }
  const view = chooseTab(picked, { pending: lists.pending.length, reviewed: lists.reviewed.length, paused: lists.paused.length }, ["pending", "reviewed", "paused"] as const);
  const applications = lists[view];
  const documents = await listRiderDocuments(actor, applications.map((a) => a.id));

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">Riders</h1>
        <p className="text-sm text-fg-muted">
          Meet each rider and check their ID, rider&apos;s permit and vehicle papers before approving. Only approved riders can receive jobs.
        </p>
        <CountTabs
          base="/ops/riders"
          current={view}
          tabs={[
            { key: "pending", label: "Waiting for review", count: lists.pending.length },
            { key: "reviewed", label: "Recently reviewed", count: lists.reviewed.length },
            { key: "paused", label: "Paused", count: lists.paused.length },
          ]}
        />
        <ListSearch base="/ops/riders" view={view} q={q} placeholder="Find a rider: name, phone, email or plate" />
      </div>

      {applications.length === 0 && (
        <p className="text-sm text-fg-muted">{q ? `No riders match "${q}" here.` : view === "pending" ? "No riders are waiting for review." : view === "paused" ? "No riders are paused." : "No riders reviewed yet."}</p>
      )}

      <ul className="grid gap-4 md:grid-cols-2">
        {applications.map((r) => (
          <li key={r.id}>
            <Card className="flex h-full flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  {r.photoUrl ? <Image src={r.photoUrl} alt={r.name} width={64} height={64} unoptimized className="h-16 w-16 rounded-full object-cover" /> : <span className="flex h-16 w-16 items-center justify-center rounded-full bg-surface text-xl font-bold">?</span>}
                  <div>
                    <h2 className="text-lg font-semibold">{r.name}</h2>
                    <p className="text-sm text-fg-muted">{r.city}</p>
                  </div>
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
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">Documents</h3>
                {(documents[r.id] ?? []).length === 0 ? (
                  <p className="text-sm text-fg-muted">Nothing uploaded yet. Check the papers in person, or ask the rider to upload them on their rider page.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {(documents[r.id] ?? []).map((d) => (
                      <DocumentReview key={d.id} id={d.id} label={d.label} status={d.status} rejectionReason={d.rejectionReason} />
                    ))}
                  </ul>
                )}
              </div>
              {r.status === "pending_verification" && <ReviewForm action={reviewRiderAction.bind(null, r.id)} requireInPersonCheck />}
              {(r.status === "active" || r.status === "suspended") && (
                <PauseForm
                  action={setRiderPausedAction.bind(null, r.id, r.status === "active")}
                  paused={r.status === "suspended"}
                  what="rider"
                  effect={
                    r.status === "active"
                      ? "They go offline and get no new jobs until resumed. Their earnings stay and they can still withdraw. Not possible during a delivery."
                      : "They can go online and take jobs again."
                  }
                />
              )}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
