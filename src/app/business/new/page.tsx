import type { Metadata } from "next";
import { listCities } from "@/modules/geo/server";
import { requireSession } from "@/modules/identity/server";
import { listVendorTypes } from "@/modules/organizations/server";
import { AuthShell } from "@/ui";
import { RegisterBusinessForm } from "../_components/register-form";

export const metadata: Metadata = { title: "Register your business" };

export default async function RegisterBusinessPage() {
  await requireSession("/business/new");
  const [cities, vendorTypes] = await Promise.all([listCities(), listVendorTypes()]);
  return (
    <AuthShell title="Register your business" subtitle="Tell us about your business. We'll check the details and let you know when you're approved.">
      <RegisterBusinessForm cities={cities} vendorTypes={vendorTypes} />
    </AuthShell>
  );
}
