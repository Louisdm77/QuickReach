import type { Metadata, Route } from "next";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/modules/identity";
import { getSession } from "@/modules/identity/server";
import { Alert, AuthShell } from "@/ui";
import { SignInForm } from "../_components/account-forms";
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
  // If the login service is slow, show the page as signed out instead of waiting.
  if (await getSession().catch(() => null)) redirect(next as Route);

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
