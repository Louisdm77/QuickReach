import type { Metadata } from "next";
import { listCities } from "@/modules/geo/server";
import { getProfile } from "@/modules/identity/server";
import { paymentsRequired } from "@/modules/logistics/server";
import { getMyAddress } from "@/modules/orders/server";
import { formatPhoneNational } from "@/platform/phone";
import { Alert } from "@/ui";
import { PageTitle } from "../../_components/app-shell";
import { customerOrGate } from "../../_components/customer-gate";
import { SendForm } from "../_components/send-form";
import { ScrollToTop } from "../../_components/scroll-to-top";

export const metadata: Metadata = { title: "Send a package" };

export default async function NewSendPage() {
  const { actor, gate } = await customerOrGate("/send/new");
  if (!actor) return gate;
  const [cities, profile, home] = await Promise.all([listCities(), getProfile(actor.userId), getMyAddress(actor)]);
  const open = cities.filter((c) => (c.status === "pilot" || c.status === "live") && c.deliveryArea);
  return (
    <>
      <ScrollToTop />
      <PageTitle back={{ href: "/send", label: "Your packages" }} sub="Tell us where the rider collects it and where it's going.">
        Send a package
      </PageTitle>
      {!paymentsRequired() && <Alert tone="warning">Online payment isn&apos;t switched on yet, so packages can&apos;t be sent. Please try again later.</Alert>}
      {open.length === 0 ? (
        <Alert tone="info">QuickReach isn&apos;t delivering in any city yet. Please check back soon.</Alert>
      ) : (
        <SendForm
          area={open[0]!.deliveryArea}
          defaultName={profile?.displayName ?? ""}
          defaultPhone={profile?.phone ? formatPhoneNational(profile.phone) : ""}
          home={home}
        />
      )}
    </>
  );
}
