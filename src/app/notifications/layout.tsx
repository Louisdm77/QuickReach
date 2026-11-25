import type { Metadata } from "next";
import { getAccountRole, requireSession } from "@/modules/identity/server";
import { db } from "@/platform/db";
import { AppShell } from "../_components/app-shell";
import { CustomerShell } from "../_components/customer-shell";
import { helpCount, notificationCount } from "../_components/help-count";

export const metadata: Metadata = { title: "Notifications" };

/** Notifications are for everyone signed in: customers keep their tabs, others get the plain frame. */
export default async function NotificationsLayout({ children }: LayoutProps<"/notifications">) {
  const session = await requireSession("/notifications");
  const role = await getAccountRole(db(), session.userId);
  if (role === "customer") return <CustomerShell>{children}</CustomerShell>;
  const area = role === "rider" ? "Rider" : role === "business" ? "Business" : role === "staff" ? "Admin" : undefined;
  return (
    <AppShell {...(area ? { area } : {})} homeHref="/home" helpCount={await helpCount(session.userId)} notificationCount={await notificationCount(session.userId)}>
      {children}
    </AppShell>
  );
}
