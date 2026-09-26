import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/modules/identity/server";
import { AuthShell } from "@/ui";
import { SignUpForm } from "../_components/account-forms";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUpPage() {
  if (await getSession()) redirect("/account");
  return (
    <AuthShell title="Create your account" subtitle="One account for ordering, running your business on QuickReach, or riding with us.">
      <SignUpForm />
    </AuthShell>
  );
}
