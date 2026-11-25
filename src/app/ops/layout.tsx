import type { Metadata } from "next";
import { getActor, requirePlatformStaff } from "@/modules/identity/server";
import { getOperationsOverview } from "@/modules/operations/server";
import { countOpenTickets } from "@/modules/support/server";
import { AppShell } from "../_components/app-shell";
import { notificationCount } from "../_components/help-count";

export const metadata: Metadata = { title: { default: "Admin", template: "%s · Deliverr Admin" }, robots: { index: false } };

export default async function OpsLayout({ children }: LayoutProps<"/ops">) {
  // Staff role + two-step verification required; everyone else gets a 404.
  await requirePlatformStaff("/ops");
  const actor = await getActor();
  // "(n)" beside tabs: things waiting for staff. A count staff can't see is left off.
  const [overview, tickets, unread] = actor
    ? await Promise.all([getOperationsOverview(actor).catch(() => null), countOpenTickets(actor).catch(() => 0), notificationCount(actor.userId)])
    : [null, 0, 0];
  return (
    <AppShell
      area="Admin"
      homeHref="/ops"
      wide
      help={false}
      notificationCount={unread}
      tabs={[
        { href: "/ops", label: "Overview", exact: true },
        { href: "/ops/deliveries", label: "Deliveries", count: overview?.deliveries.unassigned ?? 0 },
        { href: "/ops/businesses", label: "Businesses", count: overview?.businesses.pendingVerification ?? 0 },
        { href: "/ops/riders", label: "Riders", count: overview ? overview.riders.pendingVerification : 0 },
        { href: "/ops/people", label: "People" },
        { href: "/ops/support", label: "Support", count: tickets },
        { href: "/ops/payouts", label: "Rider pay" },
        { href: "/ops/business-pay", label: "Business pay" },
        { href: "/ops/money", label: "Money" },
        { href: "/ops/cities", label: "Cities & prices" },
      ]}
    >
      {children}
    </AppShell>
  );
}
