import type { Metadata } from "next";
import { requireSession } from "@/modules/identity/server";
import { AuthShell } from "@/ui";
import { ResetPasswordForm } from "../_components/account-forms";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  // Reached from the emailed link, which signs the person in for this purpose.
  await requireSession("/reset-password");
  return (
    <AuthShell title="Choose a new password">
      <ResetPasswordForm />
    </AuthShell>
  );
}
