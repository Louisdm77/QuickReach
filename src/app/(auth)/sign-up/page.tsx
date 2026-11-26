import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/modules/identity/server";
import { AuthShell } from "@/ui";
import { FIRST_PAGE, isSignUpRole, ROLE_CHOICE, RoleCards } from "../../_components/role-choices";
import { SignUpForm } from "../_components/account-forms";
import { SocialButtons } from "../_components/social-buttons";

export const metadata: Metadata = { title: "Create an account" };

/** Step 1: what do you want to do? Step 2: create the account for that. */
export default async function SignUpPage({ searchParams }: PageProps<"/sign-up">) {
  // If the login service is slow, show the page as signed out instead of waiting.
  if (await getSession().catch(() => null)) redirect("/home");
  const { as } = await searchParams;

  if (!isSignUpRole(as)) {
    return (
      <div className="flex min-h-full flex-1 flex-col items-center bg-surface px-4 py-10">
        <div className="flex w-full max-w-4xl flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-bold">What do you want to do?</h1>
            <p className="text-fg-muted">Choose one. Each account is one of these, so you get just what you need.</p>
          </div>
          <RoleCards hrefFor={(role) => `/sign-up?as=${role}`} />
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
      <SocialButtons next={FIRST_PAGE[as]} />
      <SignUpForm role={as} />
    </AuthShell>
  );
}
