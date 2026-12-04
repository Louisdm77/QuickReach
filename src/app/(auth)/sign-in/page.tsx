import type { Metadata, Route } from "next";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/modules/identity";
import { getProfile, getSession } from "@/modules/identity/server";
import { Alert, AuthShell } from "@/ui";
import { SignInForm } from "../_components/account-forms";
import { signOutAction } from "../actions";
import { SocialButtons } from "../_components/social-buttons";

export const metadata: Metadata = { title: "Sign in" };

const NOTICES: Record<string, { tone: "success" | "danger" | "info"; text: string }> = {
  signed_out: { tone: "info", text: "You have signed out." },
  link_invalid: { tone: "danger", text: "That link is invalid or has expired. Please request a new one." },
  account_unavailable: { tone: "danger", text: "This account is not available. Contact Deliverr support." },
  confirmed: { tone: "success", text: "Your email is confirmed. Sign in to continue." },
  social_failed: { tone: "danger", text: "That didn't work. Please try again, or use your email and password." },
};

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const session = await getSession().catch(() => null);
  const profile = session ? await getProfile(session.userId).catch(() => null) : null;

  if (session && profile?.status === "active") redirect(next as Route);

  if (session && profile?.status !== "active") {
    const suspended = profile?.status === "suspended";
    return (
      <AuthShell title="Account access restricted" subtitle="Your account status needs attention.">
        <Alert tone="danger" title={suspended ? "Your account has been suspended" : "This account is not available"}>
          {suspended
            ? "You cannot sign in or use Deliverr while your account is suspended. Please contact Deliverr support if you believe this is a mistake."
            : "We couldn't verify that this account is active. Please contact Deliverr support."}
        </Alert>
        <form action={signOutAction}>
          <button type="submit" className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white hover:bg-primary/90">
            Sign out
          </button>
        </form>
      </AuthShell>
    );
  }

  const key = typeof params.error === "string" ? params.error : params.signed_out ? "signed_out" : undefined;
  const notice = key ? NOTICES[key] : undefined;

  return (
    <AuthShell title="Sign in" subtitle="Welcome back to Deliverr.">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <SocialButtons next={next} />
      <SignInForm next={next} />
    </AuthShell>
  );
}
