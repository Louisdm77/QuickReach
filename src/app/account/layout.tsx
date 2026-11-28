import { getMyRiderProfile } from "@/modules/fleet/server";
import { getAccountRole, getActor, getSession } from "@/modules/identity/server";
import { db } from "@/platform/db";
import { AppShell } from "../_components/app-shell";
import { customerTabs, riderTabs } from "../_components/area-tab-counts";
import { helpCount } from "../_components/help-count";
import { AREA } from "./area";

/**
 * The Account frame: the header of the area you belong to (admin, business,
 * rider or customer). Being a layout, it stays on screen while the page
 * loads, like every other area, instead of the screen going blank.
 */
export default async function AccountLayout({ children }: LayoutProps<"/account">) {
  const session = await getSession();
  const role = session ? await getAccountRole(db(), session.userId) : null;
  const info = role ? AREA[role] : null;
  const actor = session ? await getActor() : null;
  const approvedRider = role === "rider" && session ? (await getMyRiderProfile(session.userId))?.status === "active" : false;
  const tabs = role === "customer" ? await customerTabs(actor) : approvedRider ? await riderTabs(actor) : undefined;
  return (
    <AppShell
      {...(info ? { area: info.area } : {})}
      homeHref={info?.home ?? "/start"}
      help={role !== "staff"}
      helpCount={await helpCount(session?.userId)}
      {...(tabs ? { tabs } : {})}
    >
      {children}
    </AppShell>
  );
}
