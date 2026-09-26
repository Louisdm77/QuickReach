import type { Metadata } from "next";
import { safeNextPath } from "@/modules/identity";
import { requireSession } from "@/modules/identity/server";
import { AuthShell } from "@/ui";
import { TotpSetup } from "../../_components/mfa-forms";

export const metadata: Metadata = { title: "Two-step verification" };

export default async function MfaSetupPage({ searchParams }: PageProps<"/mfa/setup">) {
  const next = safeNextPath((await searchParams).next);
  await requireSession(`/mfa/setup?next=${encodeURIComponent(next)}`);
  return (
    <AuthShell
      title="Turn on two-step verification"
      subtitle="Staff and business owners protect their accounts with a code from an authenticator app, in addition to their password."
    >
      <TotpSetup next={next} />
    </AuthShell>
  );
}
