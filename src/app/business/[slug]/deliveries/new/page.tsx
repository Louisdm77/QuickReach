import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listCities } from "@/modules/geo/server";
import { getActor, requireSession } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { Alert } from "@/ui";
import { DeliveryRequestForm } from "../../../_components/delivery-form";

export const metadata: Metadata = { title: "Request a delivery" };

export default async function NewDeliveryPage({ params }: PageProps<"/business/[slug]/deliveries/new">) {
  const { slug } = await params;
  await requireSession(`/business/${slug}/deliveries/new`);
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });

  const cities = await listCities();
  const areaOf = (cityId: string) => cities.find((c) => c.id === cityId)?.deliveryArea ?? null;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        <Link href={`/business/${slug}`} className="text-sm text-primary">
          ← {business.name}
        </Link>
        <h1 className="text-2xl font-bold">Request a delivery</h1>
        <p className="text-fg-muted">For an order you got on WhatsApp, Instagram, by phone or in your shop.</p>
      </header>
      {business.status !== "active" ? (
        <Alert tone="info">You can request deliveries once QuickReach has approved your business.</Alert>
      ) : !business.usesLogistics ? (
        <Alert tone="info">Deliveries are not switched on for this business. Contact QuickReach.</Alert>
      ) : (
        <DeliveryRequestForm organizationId={business.id} slug={slug} branches={business.branches.map((b) => ({ id: b.id, name: b.name, latitude: b.latitude, longitude: b.longitude, area: areaOf(b.cityId) }))} />
      )}
    </main>
  );
}
