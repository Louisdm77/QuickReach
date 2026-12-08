import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { getBusinessOverview, listBusinessStaff } from "@/modules/organizations/server";
import { BusinessTeam } from "../../_components/business-team";

export const metadata: Metadata = { title: "Team" };

export default async function BusinessTeamPage({ params }: PageProps<"/business/[slug]/team">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) notFound();
  const business = await getBusinessOverview(actor, slug);
  if (!actor.memberships.some((m) => m.organizationId === business.id && m.role === "owner")) notFound();
  const members = await listBusinessStaff(actor, business.id);
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-xl font-bold">Team</h1>
        <p className="mt-1 text-sm text-fg-muted">Give staff access to one branch without sharing the business owner&apos;s login.</p>
      </div>
      <BusinessTeam
        organizationId={business.id}
        slug={business.slug}
        branches={business.branches.map(({ id, name }) => ({ id, name }))}
        members={members}
      />
    </div>
  );
}
