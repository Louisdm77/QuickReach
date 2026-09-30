import type { Metadata } from "next";
import { getActor } from "@/modules/identity/server";
import { listBusinessApplications } from "@/modules/organizations/server";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, BusinessBadge, Card } from "@/ui";
import { reviewBusinessAction } from "../actions";
import { chooseTab, CountTabs } from "../_components/queue-tabs";
import { ReviewForm } from "../_components/review-form";

export const metadata: Metadata = { title: "Businesses" };

const dateTime = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

export default async function OpsBusinessesPage({ searchParams }: PageProps<"/ops/businesses">) {
  const actor = await getActor();
  if (!actor) return null;
  const picked = (await searchParams).view;

  let lists;
  try {
    const [pending, reviewed] = await Promise.all([listBusinessApplications(actor, "pending_verification"), listBusinessApplications(actor, "reviewed")]);
    lists = { pending, reviewed };
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include checking businesses.</Alert>;
  }
  const view = chooseTab(picked, { pending: lists.pending.length, reviewed: lists.reviewed.length }, ["pending", "reviewed"] as const);
  const applications = lists[view];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">Businesses</h1>
        <p className="text-sm text-fg-muted">New businesses can already request up to 5 deliveries a day. Call them and check the map pin, then verify them to remove the limit, or block them.</p>
        <CountTabs
          base="/ops/businesses"
          current={view}
          tabs={[
            { key: "pending", label: "Not verified yet", count: lists.pending.length },
            { key: "reviewed", label: "Recently checked", count: lists.reviewed.length },
          ]}
        />
      </div>

      {applications.length === 0 && (
        <p className="text-sm text-fg-muted">{view === "pending" ? "Every business is checked." : "No businesses checked yet."}</p>
      )}

      <ul className="flex flex-col gap-4">
        {applications.map((a) => (
          <li key={a.id}>
            <Card className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">{a.name}</h2>
                  <p className="text-sm text-fg-muted">
                    {a.vendorTypeName}
                    {a.usesLogistics ? " · Deliveries" : ""}
                    {a.sellsOnMarketplace ? " · Marketplace" : ""}
                  </p>
                </div>
                <BusinessBadge status={a.status} />
              </div>

              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-fg-muted">Owner</dt>
                  <dd>
                    {a.ownerName}
                    {a.ownerEmail ? ` · ${a.ownerEmail}` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-fg-muted">Phone</dt>
                  <dd>{a.contactPhone ? <a className="text-primary" href={`tel:${a.contactPhone}`}>{formatPhoneNational(a.contactPhone)}</a> : "Not given"}</dd>
                </div>
                <div>
                  <dt className="text-fg-muted">Joined</dt>
                  <dd>{dateTime.format(a.createdAt)}</dd>
                </div>
                {a.reviewedAt && (
                  <div>
                    <dt className="text-fg-muted">Checked</dt>
                    <dd>{dateTime.format(a.reviewedAt)}</dd>
                  </div>
                )}
              </dl>

              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">Branches</h3>
                {a.branches.map((b) => (
                  <div key={`${b.name}-${b.latitude}`} className="rounded-[var(--radius-md)] bg-surface p-3 text-sm">
                    <p className="font-medium">{b.name}</p>
                    <p>
                      {b.line1}
                      {b.area ? `, ${b.area}` : ""}, {b.city}
                    </p>
                    {b.landmark && <p className="text-fg-muted">Landmark: {b.landmark}</p>}
                    <a
                      className="text-primary underline"
                      href={`https://www.google.com/maps?q=${b.latitude},${b.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Check the pin on a map
                    </a>
                  </div>
                ))}
              </div>

              {a.reviewNote && <p className="text-sm"><span className="text-fg-muted">Note: </span>{a.reviewNote}</p>}
              {a.status === "pending_verification" && <ReviewForm action={reviewBusinessAction.bind(null, a.id)} approveLabel="Verify" rejectLabel="Block" notePlaceholder="Required if blocking: the reason (the business will see it)." />}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
