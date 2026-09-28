import type { Metadata } from "next";
import { listCities } from "@/modules/geo/server";
import { getAccountRole, requireSession } from "@/modules/identity/server";
import { listVendorTypes } from "@/modules/organizations/server";
import { db } from "@/platform/db";
import { AppShell, PageTitle } from "../../_components/app-shell";
import { WrongAccount } from "../../_components/wrong-account";
import { RegisterBusinessForm } from "../_components/register-form";

export const metadata: Metadata = { title: "Register your business" };

export default async function RegisterBusinessPage() {
  const session = await requireSession("/business/new");
  const role = await getAccountRole(db(), session.userId);
  if (role && role !== "business") {
    return (
      <AppShell homeHref="/home">
        <WrongAccount role={role} wanted="register a business" />
      </AppShell>
    );
  }
  const [cities, vendorTypes] = await Promise.all([listCities(), listVendorTypes()]);
  return (
    <AppShell area="Business" homeHref="/home">
      <PageTitle back={{ href: "/home", label: "Back" }} sub="You can request deliveries as soon as you finish. QuickReach will call to verify you.">
        Register your business
      </PageTitle>
      <RegisterBusinessForm cities={cities} vendorTypes={vendorTypes} />
    </AppShell>
  );
}
