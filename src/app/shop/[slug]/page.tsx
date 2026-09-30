import type { Metadata } from "next";
import { getShop } from "@/modules/catalog/server";
import { listCities } from "@/modules/geo/server";
import { getProfile } from "@/modules/identity/server";
import { paymentsRequired } from "@/modules/logistics/server";
import { getMyAddress } from "@/modules/orders/server";
import { formatPhoneNational } from "@/platform/phone";
import { Alert } from "@/ui";
import { PageTitle } from "../../_components/app-shell";
import { customerOrGate } from "../../_components/customer-gate";
import { ShopOrder } from "../_components/shop-order";

export async function generateMetadata({ params }: PageProps<"/shop/[slug]">): Promise<Metadata> {
  const shop = await getShop((await params).slug);
  return { title: shop?.name ?? "Shop" };
}

/** One shop: its products, the cart and checkout. */
export default async function ShopPage({ params }: PageProps<"/shop/[slug]">) {
  const { slug } = await params;
  const { actor, gate } = await customerOrGate(`/shop/${slug}`);
  if (!actor) return gate;
  const shop = await getShop(slug);
  if (!shop || !shop.open) {
    return (
      <>
        <PageTitle back={{ href: "/shop", label: "All shops" }}>Shop not available</PageTitle>
        <Alert tone="info">This shop isn&apos;t taking orders right now.</Alert>
      </>
    );
  }
  const [cities, profile, home] = await Promise.all([listCities(), getProfile(actor.userId), getMyAddress(actor)]);
  const area = cities.find((c) => c.id === shop.cityId)?.deliveryArea ?? null;

  return (
    <>
      <PageTitle back={{ href: "/shop", label: "All shops" }} sub={`${shop.kind}${shop.area ? ` · ${shop.area}` : ""}, ${shop.city}`}>
        {shop.name}
      </PageTitle>
      <p className="text-sm">
        <span className={`font-bold ${shop.openNow ? "text-success" : "text-danger"}`}>{shop.openNow ? "Open now" : "Closed now"}</span>
        <span className="text-fg-muted"> · {shop.hoursText}</span>
      </p>
      {!shop.openNow && (
        <Alert tone="info" title="Closed right now">
          {shop.opensNext ? `${shop.name} opens ${shop.opensNext}. ` : ""}You can look around, and order once it&apos;s open.
        </Alert>
      )}
      {!paymentsRequired() && <Alert tone="warning">Online payment isn&apos;t switched on yet, so orders can&apos;t be placed. Please try again later.</Alert>}
      <ShopOrder
        slug={shop.slug}
        shopName={shop.name}
        products={shop.products}
        pickup={{ ...shop.pickup, label: shop.name }}
        area={area}
        defaultName={profile?.displayName ?? ""}
        defaultPhone={profile?.phone ? formatPhoneNational(profile.phone) : ""}
        home={home}
        closed={!shop.openNow}
        branches={shop.branches}
      />
    </>
  );
}
