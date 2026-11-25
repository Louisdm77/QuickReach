import { notFound } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { countDeliveriesAwaitingPayment } from "@/modules/logistics/server";
import { countNewShopOrders } from "@/modules/orders/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { BusinessBadge } from "@/ui";
import { AppShell } from "../../_components/app-shell";
import { helpCount, notificationCount } from "../../_components/help-count";

/** Every business page: the business name and its two tabs. */
export default async function BusinessLayout({ children, params }: LayoutProps<"/business/[slug]">) {
  const { slug } = await params;
  await requireSession(`/business/${slug}`);
  const actor = await getActor();
  if (!actor) notFound();
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const base = `/business/${business.slug}`;
  // "(n)" beside tabs: new shop orders to accept, deliveries waiting for payment.
  const [newOrders, unpaid, help, unread] = await Promise.all([
    countNewShopOrders(actor, business.id).catch(() => 0),
    countDeliveriesAwaitingPayment(actor, business.id).catch(() => 0),
    helpCount(actor.userId),
    notificationCount(actor.userId),
  ]);
  return (
    <AppShell
      area="Business"
      homeHref={base}
      helpCount={help}
      notificationCount={unread}
      title={
        <span className="flex items-center gap-2">
          <span className="truncate">{business.name}</span>
          {business.status === "active" && <BusinessBadge status="active" />}
        </span>
      }
      tabs={[
        { href: base, label: "Deliveries", exact: true, alsoFor: [`${base}/deliveries`], icon: "send", count: unpaid },
        { href: `${base}/orders`, label: "Orders", icon: "orders", count: newOrders },
        { href: `${base}/products`, label: "Products", icon: "products" },
        { href: `${base}/money`, label: "Money", icon: "wallet" },
        { href: `${base}/branches`, label: "Branches", icon: "branches" },
      ]}
    >
      {children}
    </AppShell>
  );
}
