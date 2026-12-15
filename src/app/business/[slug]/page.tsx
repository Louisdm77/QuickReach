import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { getBusinessDashboard, listShopOrders } from "@/modules/orders/server";
import { getBusinessEarnings } from "@/modules/payments/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { Alert } from "@/ui";
import { OverviewView } from "../_components/overview-view";

export const metadata: Metadata = { title: "Business overview" };

const IN_PROGRESS = ["awaiting_shop", "preparing", "ready_for_pickup", "finding_rider", "rider_assigned", "rider_to_shop", "rider_arrived", "picked_up", "on_the_way", "rider_waiting", "returning"];

/**
 * The Business home: today's figures, what needs attention, branch
 * performance and recent reviews. Every number is read live from the database
 * by authorised services; parts the viewer's role can't see are left out.
 */
export default async function BusinessOverviewPage({ params }: PageProps<"/business/[slug]">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });

  if (business.status !== "active" && business.status !== "pending_verification") {
    return (
      <>
        {business.status === "rejected" && <Alert tone="danger" title="Blocked">{business.reviewNote ?? "This business can't operate. Contact Deliverr."}</Alert>}
        {business.status === "suspended" && <Alert tone="danger" title="Suspended">Contact Deliverr.</Alert>}
        {business.status === "closed" && <Alert tone="info" title="Closed">This business is closed.</Alert>}
      </>
    );
  }

  const membership = actor.memberships.find((m) => m.organizationId === business.id);
  const isOwner = membership?.role === "owner";
  const assignedBranches = membership?.branchIds ? business.branches.filter((b) => membership.branchIds!.includes(b.id)).map((b) => b.name) : [];
  const base = `/business/${business.slug}`;

  // Each part is loaded separately, so a part the role can't see (or a
  // passing error) leaves just that part out instead of breaking the page.
  const [dash, orders, earnings] = await Promise.all([
    getBusinessDashboard(actor, business.id).catch(() => null),
    business.sellsOnMarketplace ? listShopOrders(actor, business.id).catch(() => null) : Promise.resolve(null),
    getBusinessEarnings(actor, business.id).catch(() => null),
  ]);
  const current = (orders ?? []).filter((o) => IN_PROGRESS.includes(o.stage)).slice(0, 5);

  return (
    <OverviewView
      base={base}
      business={{ status: business.status, sellsOnMarketplace: business.sellsOnMarketplace, usesLogistics: business.usesLogistics }}
      assignedBranches={assignedBranches}
      isOwner={isOwner}
      dash={dash}
      owed={earnings?.owed ?? null}
      current={orders === null ? null : current}
      now={new Date()}
    />
  );
}
