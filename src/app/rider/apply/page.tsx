import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { enabledVehicleTypes, getMyRiderProfile } from "@/modules/fleet/server";
import { listCities } from "@/modules/geo/server";
import { getAccountRole, requireSession } from "@/modules/identity/server";
import { db } from "@/platform/db";
import { PageTitle } from "../../_components/app-shell";
import { WrongAccount } from "../../_components/wrong-account";
import { RiderApplyForm } from "../_components/apply-form";

export const metadata: Metadata = { title: "Ride with Dehlivar" };

export default async function RiderApplyPage() {
  const session = await requireSession("/rider/apply");
  const role = await getAccountRole(db(), session.userId);
  if (role && role !== "rider") return <WrongAccount role={role} wanted="ride with Dehlivar" />;
  const profile = await getMyRiderProfile(session.userId);
  if (profile && profile.status !== "rejected") redirect("/rider");
  const [cities, vehicleTypes] = await Promise.all([listCities(), enabledVehicleTypes()]);
  return (
    <>
      <PageTitle back={{ href: "/start", label: "Back" }} sub="Apply here. We'll call you to check your ID and motorcycle papers, then you can start taking jobs.">Ride with Dehlivar</PageTitle>
      <RiderApplyForm cities={cities} vehicleTypes={vehicleTypes} />
    </>
  );
}
