import type { Metadata } from "next";
import Link from "next/link";
import { getMyRiderProfile } from "@/modules/fleet/server";
import { getAccountRole, getProfile, requireSession } from "@/modules/identity/server";
import { db } from "@/platform/db";
import { supabaseServer } from "@/platform/supabase";
import { Alert, Button, buttonClasses, Card } from "@/ui";
import { cookies } from "next/headers";
import { signOutAction } from "../(auth)/actions";
import { THEME_COOKIE, themeFrom } from "../_lib/theme";
import { setThemeAction } from "../_lib/theme-actions";
import { AppShell, type Area, PageTitle } from "../_components/app-shell";
import { CUSTOMER_TABS, RIDER_TABS } from "../_components/area-tabs";

async function riderApproved(userId: string): Promise<boolean> {
  return (await getMyRiderProfile(userId))?.status === "active";
}

export const metadata: Metadata = { title: "Account" };

const THEMES = [
  { value: "light", label: "Light", icon: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" },
  { value: "dark", label: "Dark", icon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" },
  { value: "auto", label: "Like my phone", icon: "M7 2h10v20H7ZM11 18h2" },
] as const;

const AREA: Record<"staff" | "business" | "rider" | "customer", { area: Area; home: string; label: string; kind: string }> = {
  staff: { area: "Admin", home: "/ops", label: "Back to admin", kind: "QuickReach admin" },
  business: { area: "Business", home: "/home", label: "Back to your business", kind: "Business" },
  rider: { area: "Rider", home: "/rider", label: "Back to rider page", kind: "Rider" },
  customer: { area: "Shop", home: "/shop", label: "Back to the shop", kind: "Customer" },
};

/** Account settings only: who you are, sign-in security. Work happens in each area. */
export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const session = await requireSession("/account");
  const [profile, role, params] = await Promise.all([getProfile(session.userId), getAccountRole(db(), session.userId), searchParams]);
  const supabase = await supabaseServer();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const hasMfa = (factors?.totp ?? []).some((f) => f.status === "verified");
  const info = role ? AREA[role] : null;
  const theme = themeFrom((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <AppShell
      {...(info ? { area: info.area } : {})}
      homeHref={info?.home ?? "/start"}
      {...(role === "customer" ? { tabs: CUSTOMER_TABS } : role === "rider" && (await riderApproved(session.userId)) ? { tabs: RIDER_TABS } : {})}
    >
      <PageTitle back={{ href: info?.home ?? "/start", label: info?.label ?? "Back" }}>Account</PageTitle>
      {params.password_updated && <Alert tone="success">Your password has been updated.</Alert>}

      <Card className="flex flex-col gap-3">
        <Row label="Name" value={profile?.displayName ?? "Not set"} />
        <Row label="Email" value={profile?.email ?? "Not set"} />
        <Row label="Account type" value={info?.kind ?? "Not chosen yet"} />
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">Appearance</h2>
        <form action={setThemeAction} className="grid grid-cols-3 gap-2" aria-label="Light or dark">
          {THEMES.map((t) => (
            <button
              key={t.value}
              type="submit"
              name="theme"
              value={t.value}
              aria-pressed={theme === t.value}
              className={`flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-md)] border-2 px-2 text-sm font-bold ${
                theme === t.value ? "border-fg bg-accent-soft" : "border-border bg-bg"
              }`}
            >
              <svg viewBox="0 0 24 24" className="h-6 w-6 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d={t.icon} />
              </svg>
              {t.label}
            </button>
          ))}
        </form>
        <p className="text-sm text-fg-muted">Saved on this phone or computer.</p>
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">Security</h2>
        <Row label="Two-step verification" value={hasMfa ? "On" : "Off"} />
        {!hasMfa && (
          <>
            <p className="text-sm text-fg-muted">{role === "staff" ? "Required for admins. " : ""}Asks for a code from an authenticator app when you sign in.</p>
            <Link href="/mfa/setup?next=/account" className={buttonClasses("secondary")}>
              Turn on two-step verification
            </Link>
          </>
        )}
        <Link href="/forgot-password" className="text-sm font-medium text-primary">
          Change password
        </Link>
      </Card>

      <form action={signOutAction}>
        <Button type="submit" variant="secondary" fullWidth>
          Sign out
        </Button>
      </form>
    </AppShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 text-sm">
      <span className="text-fg-muted">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}
