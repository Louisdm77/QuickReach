import { getMyRiderProfile } from "@/modules/fleet/server";
import { getActor, getSession } from "@/modules/identity/server";
import { AppShell } from "../_components/app-shell";
import { riderTabs } from "../_components/area-tab-counts";
import { helpCount, notificationCount } from "../_components/help-count";

/** Every rider page uses the same frame; approved riders get Jobs and Earnings tabs. */
export default async function RiderLayout({ children }: LayoutProps<"/rider">) {
  const session = await getSession();
  const profile = session ? await getMyRiderProfile(session.userId) : null;
  const approved = profile?.status === "active";
  return (
    <AppShell
      area="Rider"
      homeHref="/rider"
      helpCount={await helpCount(session?.userId)}
      {...(session ? { notificationCount: await notificationCount(session.userId) } : {})}
      {...(approved
        ? {
            tabs: await riderTabs(await getActor()),
          }
        : {})}
    >
      {children}
    </AppShell>
  );
}
