import type { Metadata } from "next";
import { requirePlatformStaff } from "@/modules/identity/server";
import { AppShell } from "../_components/app-shell";

export const metadata: Metadata = { title: { default: "Admin", template: "%s · Dehlivar Admin" }, robots: { index: false } };

export default async function OpsLayout({ children }: LayoutProps<"/ops">) {
  // Staff role + two-step verification required; everyone else gets a 404.
  await requirePlatformStaff("/ops");

  // Keep the shared layout cheap. The overview and support pages load their
  // own counts; querying every operations dashboard here made every admin
  // route wait on seven unrelated overview queries before rendering.
  return (
    <AppShell
      area="Admin"
      homeHref="/ops"
      wide
      help={false}
      tabs={[
        { href: "/ops", label: "Overview", exact: true },
        { href: "/ops/lookup", label: "Search" },
        { href: "/ops/orders", label: "Orders" },
        { href: "/ops/deliveries", label: "Deliveries" },
        { href: "/ops/incidents", label: "Incidents" },
        { href: "/ops/businesses", label: "Businesses" },
        { href: "/ops/riders", label: "Riders" },
        { href: "/ops/people", label: "People" },
        { href: "/ops/support", label: "Support" },
        { href: "/ops/announcements", label: "Announcements" },
        { href: "/ops/reviews", label: "Reviews" },
        { href: "/ops/payouts", label: "Rider pay" },
        { href: "/ops/business-pay", label: "Business pay" },
        { href: "/ops/money", label: "Money" },
        { href: "/ops/activity", label: "Admin activity" },
        { href: "/ops/team", label: "Team" },
        { href: "/ops/cities", label: "Cities & prices" },
      ]}
    >
      {children}
    </AppShell>
  );
}
