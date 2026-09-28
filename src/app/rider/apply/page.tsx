import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { enabledVehicleTypes, getMyRiderProfile } from "@/modules/fleet/server";
import { listCities } from "@/modules/geo/server";
import { requireSession } from "@/modules/identity/server";
import { AuthShell } from "@/ui";
import { RiderApplyForm } from "../_components/apply-form";

export const metadata: Metadata = { title: "Ride with QuickReach" };

export default async function RiderApplyPage() {
  const session = await requireSession("/rider/apply");
  const profile = await getMyRiderProfile(session.userId);
  if (profile && profile.status !== "rejected") redirect("/rider");
  const [cities, vehicleTypes] = await Promise.all([listCities(), enabledVehicleTypes()]);
  return (
    <AuthShell title="Ride with QuickReach" subtitle="Earn by delivering for businesses in your city. Apply here, then we'll meet you to check your documents.">
      <RiderApplyForm cities={cities} vehicleTypes={vehicleTypes} />
    </AuthShell>
  );
}
