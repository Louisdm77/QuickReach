import type { Metadata } from "next";
import Link from "next/link";
import { getMyRiderProfile } from "@/modules/fleet/server";
import { getActor, getProfile, requireSession } from "@/modules/identity/server";
import { listMyBusinesses } from "@/modules/organizations/server";
import { supabaseServer } from "@/platform/supabase";
import { Alert, Button, buttonClasses, Card, StatusBadge } from "@/ui";
import { signOutAction } from "../(auth)/actions";

export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const session = await requireSession("/account");
  const [profile, actor, params, businesses, rider] = await Promise.all([
    getProfile(session.userId),
    getActor(),
    searchParams,
    listMyBusinesses(session.userId),
    getMyRiderProfile(session.userId),
  ]);
  const supabase = await supabaseServer();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const hasMfa = (factors?.totp ?? []).some((f) => f.status === "verified");
  const isStaff = (actor?.platformRoles.length ?? 0) > 0;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <header className="flex flex-col gap-1">
        <Link href="/" className="text-sm font-semibold uppercase tracking-wide text-primary">
          QuickReach
        </Link>
        <h1 className="text-2xl font-bold">Hello, {profile?.displayName ?? "there"}</h1>
        <p className="text-fg-muted">{profile?.email}</p>
      </header>

      {params.password_updated && <Alert tone="success">Your password has been updated.</Alert>}

      {isStaff && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-semibold">QuickReach operations</h2>
          <p className="text-sm text-fg-muted">You have staff access to the operations center.</p>
          <Link href="/ops" className={buttonClasses("primary")}>
            Open operations center
          </Link>
        </Card>
      )}

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">Security</h2>
        <p className="text-sm">
          Two-step verification: <strong>{hasMfa ? "On" : "Off"}</strong>
        </p>
        {!hasMfa && (
          <p className="text-sm text-fg-muted">
            {isStaff ? "Required for staff. " : ""}Adds a code from an authenticator app when you sign in.
          </p>
        )}
        {!hasMfa && (
          <Link href="/mfa/setup?next=/account" className={buttonClasses("secondary")}>
            Turn on two-step verification
          </Link>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">Your businesses</h2>
        {businesses.length > 0 ? (
          <ul className="flex flex-col divide-y divide-border">
            {businesses.map((b) => (
              <li key={b.slug} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/business/${b.slug}`} className="font-medium text-primary underline-offset-4 hover:underline">
                  {b.name}
                </Link>
                <StatusBadge status={b.status} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-muted">Sell on QuickReach, or use our riders to deliver the orders you get on WhatsApp and Instagram.</p>
        )}
        <Link href="/business/new" className={buttonClasses("secondary")}>
          Register a business
        </Link>
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">Ride with QuickReach</h2>
        {rider ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link href="/rider" className="font-medium text-primary underline-offset-4 hover:underline">
              Your rider application
            </Link>
            <StatusBadge status={rider.status} />
          </div>
        ) : (
          <>
            <p className="text-sm text-fg-muted">Earn by delivering for businesses in your city.</p>
            <Link href="/rider/apply" className={buttonClasses("secondary")}>
              Apply to ride
            </Link>
          </>
        )}
      </Card>

      <form action={signOutAction}>
        <Button type="submit" variant="secondary">
          Sign out
        </Button>
      </form>
    </main>
  );
}
