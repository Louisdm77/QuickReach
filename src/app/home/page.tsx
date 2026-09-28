import type { Route } from "next";
import { redirect } from "next/navigation";
import { getMyRiderProfile } from "@/modules/fleet/server";
import { getActor, getIntendedRole, requireSession } from "@/modules/identity/server";
import { listMyBusinesses } from "@/modules/organizations/server";
import { FIRST_PAGE } from "../_components/role-choices";

/**
 * Sends each person to their own area after signing in: admins to the admin
 * area, businesses to their business, riders to the rider page, customers to the shops, and new
 * people to the "what do you want to do?" screen.
 */
export default async function HomeRedirect() {
  const session = await requireSession("/home");
  const actor = await getActor();
  if (actor && actor.platformRoles.length > 0) redirect("/ops");
  const [businesses, rider] = await Promise.all([listMyBusinesses(session.userId), getMyRiderProfile(session.userId)]);
  const open = businesses.filter((b) => b.status !== "closed");
  if (open[0]) redirect(`/business/${open[0].slug}` as Route);
  if (rider && rider.status !== "offboarded") redirect("/rider");
  if (actor?.customerId) redirect("/shop");
  // No role yet: go where they said they wanted to go when they signed up.
  const intended = await getIntendedRole(session.userId);
  redirect(intended ? FIRST_PAGE[intended] : "/start");
}
