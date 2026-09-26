import type { Metadata } from "next";
import Link from "next/link";
import { getActor, getProfile, requireSession } from "@/modules/identity/server";
import { supabaseServer } from "@/platform/supabase";
import { Alert, Button, buttonClasses, Card } from "@/ui";
import { signOutAction } from "../(auth)/actions";

export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const session = await requireSession("/account");
  const [profile, actor, params] = await Promise.all([getProfile(session.userId), getActor(), searchParams]);
  const supabase = await supabaseServer();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const hasMfa = (factors?.totp ?? []).some((f) => f.status === "verified");
  const isStaff = (actor?.platformRoles.length ?? 0) > 0;
  const businesses = actor?.memberships.length ?? 0;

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

      {!isStaff && businesses === 0 && (
        <Card className="flex flex-col gap-2">
          <h2 className="font-semibold">What&apos;s next</h2>
          <p className="text-sm text-fg-muted">
            Business and rider sign-up are being built. Your account is ready and will be used for them when they open.
          </p>
        </Card>
      )}

      <form action={signOutAction}>
        <Button type="submit" variant="secondary">
          Sign out
        </Button>
      </form>
    </main>
  );
}
