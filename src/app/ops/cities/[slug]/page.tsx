import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listCitiesForAdmin } from "@/modules/geo/server";
import { getActor } from "@/modules/identity/server";
import { getCityPricing } from "@/modules/pricing/server";
import { money, toMajorString } from "@/platform/money";
import { Card } from "@/ui";
import { savePricesAction, setCityStatusAction, setDeliveryAreaAction } from "../../city-actions";
import { CityStatusForm, DeliveryAreaForm, PricesForm } from "../../_components/city-forms";

export const metadata: Metadata = { title: "City settings" };

const dateTime = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

export default async function OpsCityPage({ params }: PageProps<"/ops/cities/[slug]">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const city = (await listCitiesForAdmin(actor).catch(() => [])).find((c) => c.slug === slug);
  if (!city) notFound();
  const pricing = await getCityPricing(actor, city.id).catch(() => null);
  const show = (v: bigint | null | undefined) => (v === null || v === undefined ? "" : toMajorString(money(v, "NGN")).replace(/\.00$/, ""));
  const current: Record<string, string> = pricing
    ? {
        baseFee: show(pricing.settings.baseFeeMinor),
        perKm: show(pricing.settings.perKmMinor),
        minimum: show(pricing.settings.minimumMinor),
        maximum: show(pricing.settings.maximumMinor),
        express: show(pricing.settings.expressSurchargeMinor),
        large: show(pricing.settings.largeSurchargeMinor),
        serviceFee: show(pricing.settings.serviceFeeMinor),
        serviceFeePercent: pricing.settings.serviceFeeBps === null || pricing.settings.serviceFeeBps === undefined ? "5" : String(pricing.settings.serviceFeeBps / 100),
        riderShare: String(pricing.riderShareBps / 100),
      }
    : { riderShare: "80", serviceFeePercent: "5" };
  const next = `/ops/cities/${slug}`;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href="/ops/cities" className="text-sm text-primary">
          ← Cities
        </Link>
        <h1 className="text-2xl font-bold">{city.name}</h1>
        <p className="text-sm text-fg-muted">
          {city.region} · status <strong className="capitalize">{city.status}</strong>
        </p>
      </div>

      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">1. Delivery area</h2>
        <p className="text-sm text-fg-muted">
          {city.deliveryArea ? `Currently: within ${city.deliveryArea.radiusKm} km of the centre point.` : "Not set yet. Addresses cannot be accepted until it is."}
        </p>
        <DeliveryAreaForm
          action={setDeliveryAreaAction.bind(null, city.id, slug)}
          center={city.deliveryArea?.center ?? city.center}
          radiusKm={city.deliveryArea?.radiusKm ?? null}
          next={next}
        />
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">2. Delivery prices</h2>
        <p className="text-sm text-fg-muted">
          {pricing ? `Version ${pricing.version}, in force since ${dateTime.format(pricing.effectiveFrom)}.` : "No prices set yet. Deliveries cannot be quoted until they are."}
        </p>
        <PricesForm action={savePricesAction.bind(null, city.id, slug)} current={current} next={next} />
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">3. Open the city</h2>
        <p className="text-sm text-fg-muted">
          Opening for the pilot lets approved businesses in {city.name} request deliveries. You can pause at any time.
        </p>
        <CityStatusForm action={setCityStatusAction.bind(null, city.id, slug)} status={city.status} ready={Boolean(city.deliveryArea && pricing)} next={next} />
      </Card>
    </div>
  );
}
