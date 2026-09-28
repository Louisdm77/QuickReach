import type { Metadata } from "next";
import Link from "next/link";
import { getMyRiderProfile } from "@/modules/fleet/server";
import { getAccountRole, getProfile, requireSession } from "@/modules/identity/server";
import { db } from "@/platform/db";
import { supabaseServer } from "@/platform/supabase";
import { Alert, Button, buttonClasses, Card } from "@/ui";
import { signOutAction } from "../(auth)/actions";
import { AppShell, type Area, PageTitle } from "../_components/app-shell";
import { CUSTOMER_TABS, RIDER_TABS } from "../_components/area-tabs";

async function riderApproved(userId: string): Promise<boolean> {
  return (await getMyRiderProfile(userId))?.status === "active";
}

export const metadata: Metadata = { title: "Account" };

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
