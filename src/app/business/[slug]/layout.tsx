import { notFound } from "next/navigation";
import { getActor, requireSession } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { AppShell } from "../../_components/app-shell";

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
  return (
    <AppShell
      area="Business"
      homeHref={base}
      title={business.name}
      tabs={[
        { href: base, label: "Deliveries", exact: true, alsoFor: [`${base}/deliveries`] },
        { href: `${base}/branches`, label: "Branches" },
      ]}
    >
      {children}
    </AppShell>
  );
}
