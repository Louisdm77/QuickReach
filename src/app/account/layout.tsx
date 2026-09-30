import { getMyRiderProfile } from "@/modules/fleet/server";
import { getAccountRole, getActor, requireSession } from "@/modules/identity/server";
import { db } from "@/platform/db";
import { AppShell, type Area } from "../_components/app-shell";
import { customerTabs, riderTabs } from "../_components/area-tab-counts";
import { helpCount } from "../_components/help-count";

const AREA: Record<"staff" | "business" | "rider" | "customer", { area: Area; home: string }> = {
  staff: { area: "Admin", home: "/ops" },
  business: { area: "Business", home: "/home" },
  rider: { area: "Rider", home: "/rider" },
  customer: { area: "Shop", home: "/shop" },
};

/** The Account page keeps the frame of the person's area (header and tabs), also while it loads. */
export default async function AccountLayout({ children }: LayoutProps<"/account">) {
  const session = await requireSession("/account");
  const role = await getAccountRole(db(), session.userId);
  const info = role ? AREA[role] : null;
  const actor = await getActor();
  const [unread, tabs] = await Promise.all([
    helpCount(session.userId),
    role === "customer"
      ? customerTabs(actor)
      : role === "rider" && (await getMyRiderProfile(session.userId))?.status === "active"
        ? riderTabs(actor)
        : Promise.resolve(undefined),
  ]);
  return (
    <AppShell {...(info ? { area: info.area } : {})} homeHref={info?.home ?? "/start"} help={role !== "staff"} helpCount={unread} {...(tabs ? { tabs } : {})}>
      {children}
    </AppShell>
  );
}
