import { getMyRiderProfile } from "@/modules/fleet/server";
import { getSession } from "@/modules/identity/server";
import { AppShell } from "../_components/app-shell";

/** Every rider page uses the same frame; approved riders get Jobs and Earnings tabs. */
export default async function RiderLayout({ children }: LayoutProps<"/rider">) {
  const session = await getSession();
  const profile = session ? await getMyRiderProfile(session.userId) : null;
  const approved = profile?.status === "active";
  return (
    <AppShell
      area="Rider"
      homeHref="/rider"
      {...(approved
        ? {
            tabs: [
              { href: "/rider", label: "Jobs", exact: true },
              { href: "/rider/history", label: "History" },
              { href: "/rider/earnings", label: "Earnings" },
            ],
          }
        : {})}
    >
      {children}
    </AppShell>
  );
}
