import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { listCities } from "@/modules/geo/server";
import { getActor } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { Alert } from "@/ui";
import { PageTitle } from "../../../../_components/app-shell";
import { DeliveryRequestForm } from "../../../_components/delivery-form";

export const metadata: Metadata = { title: "Request a delivery" };

export default async function NewDeliveryPage({ params }: PageProps<"/business/[slug]/deliveries/new">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });

  const cities = await listCities();
  const areaOf = (cityId: string) => cities.find((c) => c.id === cityId)?.deliveryArea ?? null;

  return (
    <>
      <PageTitle back={{ href: `/business/${slug}`, label: "All deliveries" }} sub="For an order from WhatsApp, Instagram, a phone call or your shop.">
        Request a delivery
      </PageTitle>
      {business.status !== "active" && business.status !== "pending_verification" ? (
        <Alert tone="info">This business can&apos;t request deliveries. Contact QuickReach.</Alert>
      ) : !business.usesLogistics ? (
        <Alert tone="info">Deliveries are not switched on for this business. Contact QuickReach.</Alert>
      ) : (
        <DeliveryRequestForm organizationId={business.id} slug={slug} branches={business.branches.map((b) => ({ id: b.id, name: b.name, latitude: b.latitude, longitude: b.longitude, area: areaOf(b.cityId) }))} />
      )}
    </>
  );
}
