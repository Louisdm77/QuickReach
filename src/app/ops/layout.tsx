import type { Metadata } from "next";
import Link from "next/link";
import { getProfile, requirePlatformStaff } from "@/modules/identity/server";
import { Button } from "@/ui";
import { signOutAction } from "../(auth)/actions";
import { OpsNav } from "./_components/ops-nav";

export const metadata: Metadata = { title: { default: "Operations", template: "%s · QuickReach Operations" }, robots: { index: false } };

export default async function OpsLayout({ children }: LayoutProps<"/ops">) {
  // Staff role + two-step verification required; everyone else gets a 404.
  const { session, actor } = await requirePlatformStaff("/ops");
  const profile = await getProfile(session.userId);
  const roles = actor.platformRoles.map((r) => r.role.replaceAll("_", " ")).join(", ");

  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface">
      <header className="border-b border-border bg-bg">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Link href="/ops" className="font-bold text-primary">
              QuickReach Operations
            </Link>
            <span className="rounded-full border border-border px-2 py-0.5 text-xs capitalize text-fg-muted">{roles}</span>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <Link href="/account" className="text-fg-muted hover:text-fg">
              {profile?.displayName}
            </Link>
            <form action={signOutAction}>
              <Button type="submit" variant="ghost">
                Sign out
              </Button>
            </form>
          </div>
        </div>
        <div className="mx-auto w-full max-w-6xl px-4 pb-2">
          <OpsNav />
        </div>
      </header>
      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</div>
    </div>
  );
}
