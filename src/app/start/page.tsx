import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAccountRole, getProfile, requireSession } from "@/modules/identity/server";
import { db } from "@/platform/db";
import { AppShell, PageTitle } from "../_components/app-shell";
import { FIRST_PAGE, RoleCards } from "../_components/role-choices";

export const metadata: Metadata = { title: "Get started" };

/**
 * For accounts that don't have a role yet (for example someone who signed in
 * with Google without choosing first). Each account is one thing.
 */
export default async function StartPage() {
  const session = await requireSession("/start");
  if (await getAccountRole(db(), session.userId)) redirect("/home");
  const profile = await getProfile(session.userId);

  return (
    <AppShell homeHref="/start">
      <PageTitle sub="Choose one. You can't change this later on the same account.">Welcome{profile?.displayName ? `, ${profile.displayName}` : ""}. What do you want to do?</PageTitle>
      <RoleCards hrefFor={(role) => FIRST_PAGE[role]} />
    </AppShell>
  );
}
