import { notFound, redirect } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { countDeliveriesAwaitingPayment } from "@/modules/logistics/server";
import { newShopOrders } from "@/modules/orders/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { BusinessBadge } from "@/ui";
import { AppShell } from "../../_components/app-shell";
import { helpCount } from "../../_components/help-count";
import { NewOrderWatcher } from "../_components/new-order-watcher";

/** Every business page: the business name and its two tabs. */
export default async function BusinessLayout({ children, params }: LayoutProps<"/business/[slug]">) {
  const { slug } = await params;
  await requireSession(`/business/${slug}`);
  const actor = await getActor();
  if (!actor) notFound();
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") redirect(actor.customerId ? "/shop" : "/home");
    throw error;
  });
  const base = `/business/${business.slug}`;
  const membership = actor.memberships.find((m) => m.organizationId === business.id);
  const branchIds = membership?.branchIds;
  const assignedBranch = branchIds?.length === 1
    ? business.branches.find((branch) => branch.id === branchIds[0])
    : undefined;
  const roleLabel: Record<string, string> = {
    owner: "Owner",
    manager: "Business manager",
    branch_manager: "Branch manager",
    staff: "Staff",
    finance: "Finance",
    developer: "Developer",
  };
  // "(n)" beside tabs: new shop orders to accept, deliveries waiting for payment.
  const [waiting, unpaid, help] = await Promise.all([
    newShopOrders(actor, business.id).catch(() => ({ count: 0, newest: null, newestAt: null })),
    countDeliveriesAwaitingPayment(actor, business.id).catch(() => 0),
    helpCount(actor.userId),
  ]);
  return (
    <AppShell
      area="Business"
      homeHref={base}
      helpCount={help}
      title={
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{business.name}</span>
            {business.status === "active" && <BusinessBadge status="active" />}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 font-sans text-xs font-semibold text-fg-muted">
            {assignedBranch && <span>Branch: {assignedBranch.name}</span>}
            <span>Your role: {membership ? roleLabel[membership.role] : "Team member"}</span>
          </span>
        </span>
      }
      tabs={[
        { href: base, label: "Overview", exact: true, icon: "home" },
        { href: `${base}/deliveries`, label: "Deliveries", icon: "send", count: unpaid },
        { href: `${base}/orders`, label: "Orders", icon: "orders", count: waiting.count },
        { href: `${base}/products`, label: "Products", icon: "products" },
        { href: `${base}/money`, label: "Money", icon: "wallet" },
        { href: `${base}/branches`, label: "Branches", icon: "branches" },
        ...(actor.memberships.some((m) => m.organizationId === business.id && m.role === "owner")
          ? [{ href: `${base}/team`, label: "Team", icon: "account" as const }]
          : []),
      ]}
    >
      {children}
      <NewOrderWatcher organizationId={business.id} slug={business.slug} count={waiting.count} newestAt={waiting.newestAt} />
    </AppShell>
  );
}
