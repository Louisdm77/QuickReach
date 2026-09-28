import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listCities } from "@/modules/geo/server";
import { getActor, requireSession } from "@/modules/identity/server";
import { listOrganizationDeliveries } from "@/modules/logistics/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { formatPhoneNational } from "@/platform/phone";
import { Alert, buttonClasses, Card, DeliveryStatusBadge, StatusBadge } from "@/ui";
import { AddBranchForm } from "../_components/add-branch-form";
import { BranchPin } from "../_components/branch-pin-form";

export const metadata: Metadata = { title: "Your business" };

export default async function BusinessPage({ params, searchParams }: PageProps<"/business/[slug]">) {
  const { slug } = await params;
  await requireSession(`/business/${slug}`);
  const actor = await getActor();
  if (!actor) return null;
  // Throws a 404-style error for businesses this person is not a member of.
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const canDeliver = business.status === "active" && business.usesLogistics;
  const [cities, query, deliveries] = await Promise.all([
    listCities(),
    searchParams,
    canDeliver ? listOrganizationDeliveries(actor, business.id, 20).catch(() => []) : Promise.resolve([]),
  ]);

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <Link href="/account" className="text-sm text-primary">
          ← Your account
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">{business.name}</h1>
          <StatusBadge status={business.status} />
        </div>
        <p className="text-sm text-fg-muted">
          {business.vendorTypeName}
          {business.usesLogistics ? " · Deliveries" : ""}
          {business.sellsOnMarketplace ? " · Marketplace" : ""}
        </p>
      </header>

      {query.registered && <Alert tone="success" title="Submitted">Thanks. Your business is now waiting for review by QuickReach.</Alert>}

      {business.status === "pending_verification" && (
        <Card className="flex flex-col gap-2">
          <h2 className="font-semibold">What happens next</h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>A QuickReach team member checks your details and may call the branch number.</li>
            <li>Once approved, this page will show it and you&apos;ll be able to use QuickReach.</li>
            <li>Make sure the map pin for each branch is right: riders will use it.</li>
          </ol>
        </Card>
      )}
      {business.status === "rejected" && (
        <Alert tone="danger" title="Not approved yet">
          {business.reviewNote ?? "Contact QuickReach for details."}
        </Alert>
      )}
      {business.status === "active" && !canDeliver && (
        <Alert tone="success" title="Approved">
          Your business is verified. Listing products on the marketplace is being built and will appear here.
        </Alert>
      )}

      {canDeliver && (
        <section className="flex flex-col gap-3" aria-labelledby="deliveries-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="deliveries-heading" className="text-lg font-semibold">
              Deliveries
            </h2>
            <Link href={`/business/${business.slug}/deliveries/new`} className={buttonClasses("primary")}>
              Request a delivery
            </Link>
          </div>
          {deliveries.length === 0 ? (
            <p className="text-sm text-fg-muted">No deliveries yet. Got an order on WhatsApp? Request a rider for it here.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border">
              {deliveries.map((d) => (
                <li key={d.reference}>
                  <Link href={`/business/${business.slug}/deliveries/${d.reference}`} className="flex flex-wrap items-center justify-between gap-2 p-3 hover:bg-surface">
                    <span className="flex flex-col">
                      <span className="font-medium">{d.recipientName}</span>
                      <span className="text-sm text-fg-muted">
                        {d.reference} · {d.dropoff}
                      </span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="text-sm tabular-nums">{format(fromDto(d.fee))}</span>
                      <DeliveryStatusBadge status={d.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="branches-heading">
        <h2 id="branches-heading" className="text-lg font-semibold">
          Branches
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {business.branches.map((b) => (
            <li key={b.id}>
              <Card className="flex h-full flex-col gap-1 text-sm">
                <p className="font-semibold">{b.name}</p>
                <p>
                  {b.line1}
                  {b.area ? `, ${b.area}` : ""}, {b.city}
                </p>
                {b.landmark && <p className="text-fg-muted">Landmark: {b.landmark}</p>}
                {b.phone && <p className="text-fg-muted">{formatPhoneNational(b.phone)}</p>}
                <BranchPin
                  organizationId={business.id}
                  slug={business.slug}
                  branch={{ id: b.id, name: b.name, latitude: b.latitude, longitude: b.longitude }}
                  area={cities.find((c) => c.id === b.cityId)?.deliveryArea ?? null}
                  canEdit={business.canManageBranches}
                />
              </Card>
            </li>
          ))}
        </ul>
      </section>

      {business.canManageBranches && (
        <details className="rounded-[var(--radius-lg)] border border-border p-4">
          <summary className="cursor-pointer font-semibold">Add another branch</summary>
          <div className="mt-4">
            <AddBranchForm organizationId={business.id} slug={business.slug} cities={cities} />
          </div>
        </details>
      )}
    </main>
  );
}
