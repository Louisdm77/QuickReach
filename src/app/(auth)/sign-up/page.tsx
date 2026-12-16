import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/modules/identity/server";
import { AuthShell } from "@/ui";
import { isSignUpRole, ROLE_CHOICE, RoleCards } from "../../_components/role-choices";
import { SignUpForm } from "../_components/account-forms";
import { SocialButtons } from "../_components/social-buttons";

export const metadata: Metadata = { title: "Create an account" };

/**
 * Google users authenticate first; /home sends new accounts to role selection
 * and existing accounts to their established area. Email users choose a role
 * before creating their password-based account.
 */
export default async function SignUpPage({ searchParams }: PageProps<"/sign-up">) {
  if (await getSession().catch(() => null)) redirect("/home");
  const { as } = await searchParams;

  if (!isSignUpRole(as)) {
    return (
      <div className="flex min-h-full flex-1 flex-col items-center bg-surface px-4 py-10">
        <div className="flex w-full max-w-4xl flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-bold">Create your account</h1>
            <p className="text-fg-muted">Continue with Google, or choose the type of account you want to create.</p>
          </div>
          <AuthShell title="Continue to Dehlivar">
            <SocialButtons next="/home" dividerLabel="or choose your account type" />
          </AuthShell>
          <RoleCards hrefFor={(role) => `/sign-up?as=${role}`} customerHref="/sign-up?as=customer" />
          <p className="text-sm text-fg-muted">
            Already have an account?{" "}
            <Link href="/sign-in" className="font-semibold text-primary">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    );
  }

  const choice = ROLE_CHOICE[as];
  return (
    <AuthShell
      title="Create your account"
      subtitle={
        <span>
          {choice.title}.{" "}
          <Link href="/sign-up" className="font-semibold text-primary">
            Change
          </Link>
        </span>
      }
    >
      <SignUpForm role={as} />
    </AuthShell>
  );
}
