import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/modules/identity/server";
import { AuthShell } from "@/ui";
import { SignUpForm } from "../_components/account-forms";
import { SocialButtons } from "../_components/social-buttons";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUpPage() {
  if (await getSession()) redirect("/home");
  return (
    <AuthShell title="Create your account" subtitle="For businesses and riders. It takes one minute.">
      <SocialButtons next="/home" />
      <SignUpForm />
    </AuthShell>
  );
}
