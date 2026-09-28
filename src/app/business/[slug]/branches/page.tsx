import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { listCities } from "@/modules/geo/server";
import { getActor } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { formatPhoneNational } from "@/platform/phone";
import { Card } from "@/ui";
import { AddBranchForm } from "../../_components/add-branch-form";
import { BranchPin } from "../../_components/branch-pin-form";

export const metadata: Metadata = { title: "Branches" };

/** Where riders collect from. Each branch has an address, a phone and a map pin. */
export default async function BranchesPage({ params }: PageProps<"/business/[slug]/branches">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const cities = await listCities();

  return (
    <>
      <p className="text-sm text-fg-muted">Riders collect packages from these places. Make sure each pin is exactly right.</p>
      <ul className="flex flex-col gap-4">
        {business.branches.map((b) => (
          <li key={b.id}>
            <Card className="flex flex-col gap-2 text-sm">
              <p className="text-base font-bold">{b.name}</p>
              <p>
                {b.line1}
                {b.area ? `, ${b.area}` : ""}, {b.city}
              </p>
              {b.landmark && <p className="text-fg-muted">Landmark: {b.landmark}</p>}
              {b.phone && <p className="text-fg-muted">Phone: {formatPhoneNational(b.phone)}</p>}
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
      {business.canManageBranches && (
        <details className="rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          <summary className="cursor-pointer font-semibold text-primary">+ Add another branch</summary>
          <div className="mt-4">
            <AddBranchForm organizationId={business.id} slug={business.slug} cities={cities} />
          </div>
        </details>
      )}
    </>
  );
}
