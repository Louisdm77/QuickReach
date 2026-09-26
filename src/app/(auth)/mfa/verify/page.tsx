import type { Metadata } from "next";
import { safeNextPath } from "@/modules/identity";
import { requireSession } from "@/modules/identity/server";
import { AuthShell } from "@/ui";
import { TotpVerify } from "../../_components/mfa-forms";

export const metadata: Metadata = { title: "Verify it's you" };

export default async function MfaVerifyPage({ searchParams }: PageProps<"/mfa/verify">) {
  const next = safeNextPath((await searchParams).next);
  await requireSession(`/mfa/verify?next=${encodeURIComponent(next)}`);
  return (
    <AuthShell title="Verify it's you" subtitle="Enter the 6-digit code from your authenticator app.">
      <TotpVerify next={next} />
    </AuthShell>
  );
}
