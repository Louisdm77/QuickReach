import type { Metadata } from "next";
import { requirePlatformStaff } from "@/modules/identity/server";
import { AppShell } from "../_components/app-shell";

export const metadata: Metadata = { title: { default: "Admin", template: "%s · QuickReach Admin" }, robots: { index: false } };

export default async function OpsLayout({ children }: LayoutProps<"/ops">) {
  // Staff role + two-step verification required; everyone else gets a 404.
  await requirePlatformStaff("/ops");
  return (
    <AppShell
      area="Admin"
      homeHref="/ops"
      wide
      tabs={[
        { href: "/ops", label: "Overview", exact: true },
        { href: "/ops/deliveries", label: "Deliveries" },
        { href: "/ops/businesses", label: "Businesses" },
        { href: "/ops/riders", label: "Riders" },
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
