import type { Metadata } from "next";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/modules/identity";
import { requireSession } from "@/modules/identity/server";
import { supabaseServer } from "@/platform/supabase";
import { AuthShell } from "@/ui";
import { TotpVerify } from "../../_components/mfa-forms";

export const metadata: Metadata = { title: "Authenticator verification" };

export default async function MfaVerifyPage({ searchParams }: PageProps<"/mfa/verify">) {
  const next = safeNextPath((await searchParams).next);
  await requireSession("/mfa/verify?next=" + encodeURIComponent(next));
  const supabase = await supabaseServer();
  const { data: factors, error } = await supabase.auth.mfa.listFactors();
  if (error) {
    return <AuthShell title="Verify your identity" subtitle="We could not check your authenticator setup. Please reload and try again."><p className="text-sm text-fg-muted">Your account security settings could not be loaded.</p></AuthShell>;
  }
  const hasVerifiedFactor = (factors?.totp ?? []).some((factor) => factor.status === "verified");
  if (!hasVerifiedFactor) redirect(("/mfa/setup?next=" + encodeURIComponent(next)) as Route);
  return <AuthShell title="Verify your identity" subtitle="Enter the 6-digit code from your authenticator app."><TotpVerify next={next} /></AuthShell>;
}
