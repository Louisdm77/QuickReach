import type { Metadata } from "next";
import { safeNextPath } from "@/modules/identity";
import { listCities } from "@/modules/geo/server";
import { getMyAddress } from "@/modules/orders/server";
import { PageTitle } from "../_components/app-shell";
import { customerOrGate } from "../_components/customer-gate";
import { AddressForm } from "./address-form";

export const metadata: Metadata = { title: "Your address" };

/** The customer's home address: used for shop orders and as the pickup for packages. */
export default async function AddressPage({ searchParams }: PageProps<"/address">) {
  const { actor, gate } = await customerOrGate("/address");
  if (!actor) return gate;
  const query = await searchParams;
  const next = safeNextPath(query.next, "/shop");
  const [current, cities] = await Promise.all([getMyAddress(actor), listCities()]);
  const area = cities.find((c) => (c.status === "pilot" || c.status === "live") && c.deliveryArea)?.deliveryArea ?? null;
  return (
    <>
      <PageTitle back={{ href: next, label: "Back" }} sub="We use it for your shop orders and to collect packages you send. You can change it for any single order.">
        {current ? "Your address" : "Where should we deliver?"}
      </PageTitle>
      <AddressForm current={current} area={area} next={next} />
    </>
  );
}
