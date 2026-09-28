import type { Metadata } from "next";
import type { Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { listOrganizationDeliveries } from "@/modules/logistics/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { Alert, buttonClasses, Card, DeliveryStatusBadge } from "@/ui";

export const metadata: Metadata = { title: "Deliveries" };

const when = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const ACTIVE = ["pending", "searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit"];

export default async function BusinessHome({ params, searchParams }: PageProps<"/business/[slug]">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  const canDeliver = business.status === "active" && business.usesLogistics;
  const [query, deliveries] = await Promise.all([
    searchParams,
    canDeliver ? listOrganizationDeliveries(actor, business.id, 30).catch(() => []) : Promise.resolve([]),
  ]);
  const base = `/business/${business.slug}`;
  const active = deliveries.filter((d) => ACTIVE.includes(d.status));
  const past = deliveries.filter((d) => !ACTIVE.includes(d.status));

  if (business.status !== "active") {
    return (
      <>
        {query.registered && <Alert tone="success" title="Application sent">Thanks! QuickReach will check your details.</Alert>}
        {business.status === "pending_verification" && (
          <Card className="flex flex-col gap-3">
            <p className="text-sm font-semibold uppercase tracking-wide text-warning">Waiting for approval</p>
            <h1 className="text-xl font-bold">We&apos;re checking your business</h1>
            <p className="text-fg-muted">QuickReach may call your branch number. Once approved, you can request deliveries right here.</p>
            <Link href={`${base}/branches` as Route} className="text-sm font-semibold text-primary">
              Check your branch pin is right →
            </Link>
          </Card>
        )}
        {business.status === "rejected" && (
          <Alert tone="danger" title="Not approved">
            {business.reviewNote ?? "Contact QuickReach for details."}
          </Alert>
        )}
        {business.status === "suspended" && <Alert tone="danger" title="Suspended">Contact QuickReach.</Alert>}
        {business.status === "closed" && <Alert tone="info" title="Closed">This business is closed.</Alert>}
      </>
    );
  }

  if (!canDeliver) {
    return <Alert tone="info" title="Approved">Deliveries are not switched on for this business. Contact QuickReach.</Alert>;
  }

  return (
    <>
      <Link href={`${base}/deliveries/new` as Route} className={`${buttonClasses("primary", true)} min-h-14 text-base`}>
        + Request a delivery
      </Link>

      <Section title="In progress" empty="Nothing on the way right now." items={active} base={base} />
      {past.length > 0 && <Section title="Earlier" items={past} base={base} />}
    </>
  );
}

function Section({ title, items, base, empty }: { title: string; items: Awaited<ReturnType<typeof listOrganizationDeliveries>>; base: string; empty?: string }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className="text-sm font-semibold uppercase tracking-wide text-fg-muted">{title}</h2>
      {items.length === 0 ? (
        <p className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg p-4 text-sm text-fg-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
          {items.map((d) => (
            <li key={d.reference} className="border-b border-border last:border-b-0">
              <Link href={`${base}/deliveries/${d.reference}` as Route} className="flex items-center justify-between gap-3 p-4 hover:bg-surface">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-semibold">{d.recipientName}</span>
                  <span className="truncate text-sm text-fg-muted">{d.dropoff}</span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <DeliveryStatusBadge status={d.status} />
                  <span className="text-xs text-fg-muted">
                    {when.format(d.createdAt)} · {format(fromDto(d.fee))}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
