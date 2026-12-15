import type { Metadata } from "next";
import type { Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { listOrganizationDeliveries } from "@/modules/logistics/server";
import { listShopOrders, newShopOrders } from "@/modules/orders/server";
import { getBusinessEarnings } from "@/modules/payments/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { Alert, Card } from "@/ui";

export const metadata: Metadata = { title: "Business overview" };

const MOVING_ORDERS = ["ready_for_pickup", "finding_rider", "rider_assigned", "rider_to_shop", "rider_arrived", "picked_up", "on_the_way", "rider_waiting", "returning"];

/** A read-only operating snapshot. All counts and figures come from existing authorised services. */
export default async function BusinessOverviewPage({ params }: PageProps<"/business/[slug]">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });

  if (business.status !== "active" && business.status !== "pending_verification") {
    return (
      <>
        {business.status === "rejected" && <Alert tone="danger" title="Blocked">{business.reviewNote ?? "This business can't operate. Contact Deliverr."}</Alert>}
        {business.status === "suspended" && <Alert tone="danger" title="Suspended">Contact Deliverr.</Alert>}
        {business.status === "closed" && <Alert tone="info" title="Closed">This business is closed.</Alert>}
      </>
    );
  }

  const [orders, newOrderSummary, deliveries, earnings] = await Promise.all([
    business.sellsOnMarketplace ? listShopOrders(actor, business.id).catch(() => null) : Promise.resolve(null),
    business.sellsOnMarketplace ? newShopOrders(actor, business.id).catch(() => null) : Promise.resolve(null),
    business.usesLogistics ? listOrganizationDeliveries(actor, business.id, 30).catch(() => null) : Promise.resolve(null),
    getBusinessEarnings(actor, business.id).catch(() => null),
  ]);
  const newOrders = orders?.filter((order) => order.stage === "awaiting_shop") ?? [];
  const preparingOrders = orders?.filter((order) => order.stage === "preparing") ?? [];
  const movingOrders = orders?.filter((order) => MOVING_ORDERS.includes(order.stage)) ?? [];
  const base = \`/business/\${business.slug}\`;
  const activeOrders = [...newOrders, ...preparingOrders, ...movingOrders].slice(0, 5);

  return (
    <div className="flex flex-col gap-6">
      <section className="relative isolate overflow-hidden rounded-[26px] border border-primary/10 bg-primary-soft px-5 py-6 shadow-sm sm:px-7 sm:py-8">
        <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full border-[22px] border-primary/10 sm:h-60 sm:w-60" />
        <div className="pointer-events-none absolute -right-2 bottom-[-4.5rem] h-36 w-36 rounded-full bg-white/45" />
        <div className="relative z-[1] max-w-[78%] sm:max-w-[68%]">
          <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.18em] text-primary">Business workspace</p>
          <h1 className="text-[30px] font-extrabold leading-[1.08] tracking-tight text-fg sm:text-[38px]">{business.name}</h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-fg-muted sm:text-base">Your operations, orders and earnings — organised in one place.</p>
          <div className="mt-4 inline-flex min-h-9 items-center gap-2 rounded-full border border-primary/15 bg-white/75 px-3 text-xs font-bold text-primary">
            <span className="h-2 w-2 rounded-full bg-success" />
            {business.status === "pending_verification" ? "Verification in progress" : "Business workspace"}
          </div>
        </div>
        <div className="pointer-events-none absolute bottom-3 right-3 hidden h-24 w-24 items-center justify-center rounded-full bg-white/55 text-primary sm:flex">
          <svg viewBox="0 0 64 64" className="h-14 w-14 fill-none stroke-current" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="10" y="13" width="44" height="39" rx="6" />
            <path d="M10 25h44M21 19h.1M28 19h.1M21 34h9M21 42h6M37 35l4 4 8-9" />
          </svg>
        </div>
      </section>

      {business.status === "pending_verification" && (
        <Alert tone="info" title="Verification pending">You can use the available business tools while Deliverr reviews your business.</Alert>
      )}

      {(newOrderSummary !== null || earnings !== null) && (
        <section className="grid grid-cols-2 gap-3" aria-label="Business performance">
          {newOrderSummary !== null && <Metric label="Needs attention" value={newOrderSummary.count.toString()} detail="Paid orders awaiting a branch decision" symbol="!" emphasis={newOrderSummary.count > 0} />}
          {earnings !== null && <Metric label="Sales this week" value={format(fromDto(earnings.salesThisWeek))} detail="Delivered marketplace orders, after commission" symbol="₦" />}
        </section>
      )}

      <section className="flex flex-col gap-3" aria-label="Needs attention">
        <SectionHeading title="Needs attention" detail="Items that may need your action" href={orders !== null ? \`\${base}/orders\` as Route : undefined} linkLabel="All orders" />
        {orders === null && deliveries === null ? (
          <p className="rounded-2xl border border-dashed border-border bg-bg p-4 text-sm text-fg-muted">Your role does not include access to order or delivery summaries.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {orders !== null && (
              <Link href={\`\${base}/orders\` as Route} className="group block">
                <Card className="flex h-full flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-bg shadow-sm transition hover:border-primary/35 hover:shadow-md">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-lg font-extrabold text-primary">↗</span>
                    <span className="min-w-0"><span className="block font-bold">New shop orders</span><span className="mt-1 block text-xs text-fg-muted">Paid orders waiting for a branch decision</span></span>
                  </span>
                  <span className="rounded-full bg-primary-soft px-3 py-1.5 text-sm font-extrabold tabular-nums text-primary">{newOrderSummary?.count ?? newOrders.length}</span>
                </Card>
              </Link>
            )}
            {deliveries !== null && (
              <Link href={\`\${base}/deliveries\` as Route} className="group block">
                <Card className="flex h-full flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-bg shadow-sm transition hover:border-primary/35 hover:shadow-md">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-lg font-extrabold text-accent-fg">⌁</span>
                    <span className="min-w-0"><span className="block font-bold">Delivery requests</span><span className="mt-1 block text-xs text-fg-muted">Review your business deliveries</span></span>
                  </span>
                  <span className="text-sm font-bold text-primary transition group-hover:translate-x-0.5">View →</span>
                </Card>
              </Link>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-label="Current orders">
        <SectionHeading title="Current orders" detail="A quick look at orders in progress" href={orders !== null ? \`\${base}/orders\` as Route : undefined} linkLabel="Manage orders" />
        {orders === null ? (
          <p className="text-sm text-fg-muted">Order summaries are not available for this role.</p>
        ) : activeOrders.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border bg-bg p-5 text-sm text-fg-muted">No active marketplace orders right now. New orders will appear here.</p>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border bg-bg shadow-sm">
            <div className="flex flex-col divide-y divide-border">
              {activeOrders.map((order) => (
                <div key={order.reference} className="flex items-center justify-between gap-3 p-3.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{order.reference}</p>
                    <p className="mt-1 truncate text-xs text-fg-muted">{order.branchName ? \`\${order.branchName} · \` : ""}{order.fulfillmentMethod === "pickup" ? "Store pickup" : "Delivery"}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-primary-soft px-2.5 py-1 text-[11px] font-bold capitalize text-primary">{order.stage.replaceAll("_", " ")}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-label="Business tools">
        <div><h2 className="text-lg font-extrabold tracking-tight">Manage your business</h2><p className="mt-1 text-xs text-fg-muted">Everything you need to run your Deliverr shop.</p></div>
        <div className="grid grid-cols-2 gap-3">
          <Shortcut href={\`\${base}/orders\` as Route} title="Orders" detail="Accept, prepare and complete" symbol="▤" />
          <Shortcut href={\`\${base}/products\` as Route} title="Products" detail="Manage products and availability" symbol="▦" />
          <Shortcut href={\`\${base}/money\` as Route} title="Money" detail="Balances and withdrawals" symbol="₦" />
          <Shortcut href={\`\${base}/branches\` as Route} title="Branches" detail="Locations and branch details" symbol="⌖" />
        </div>
      </section>
    </div>
  );
}

function SectionHeading({ title, detail, href, linkLabel }: { title: string; detail: string; href?: Route; linkLabel?: string }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div><h2 className="text-lg font-extrabold tracking-tight">{title}</h2><p className="mt-1 text-xs text-fg-muted">{detail}</p></div>
      {href && linkLabel && <Link href={href} className="shrink-0 text-xs font-bold text-primary">{linkLabel} →</Link>}
    </div>
  );
}

function Metric({ label, value, detail, symbol, emphasis = false }: { label: string; value: string; detail: string; symbol: string; emphasis?: boolean }) {
  return (
    <Card className={\`flex min-h-32 flex-col justify-between gap-3 rounded-2xl border shadow-sm \${emphasis ? "border-primary/35 bg-primary-soft/45" : "border-border bg-bg"}\`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-bold text-fg-muted">{label}</p>
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-soft text-sm font-extrabold text-primary">{symbol}</span>
      </div>
      <div><p className="text-2xl font-extrabold tabular-nums tracking-tight">{value}</p><p className="mt-1 text-[11px] leading-relaxed text-fg-muted">{detail}</p></div>
    </Card>
  );
}

function Shortcut({ href, title, detail, symbol }: { href: Route; title: string; detail: string; symbol: string }) {
  return (
    <Link href={href} className="group block">
      <Card className="flex h-full min-h-28 flex-col justify-between gap-4 rounded-2xl border border-border bg-bg shadow-sm transition hover:border-primary/35 hover:shadow-md">
        <div className="flex items-center justify-between gap-2">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-lg font-extrabold text-primary">{symbol}</span>
          <span className="text-lg font-semibold text-primary transition group-hover:translate-x-0.5">↗</span>
        </div>
        <div><p className="text-sm font-extrabold">{title}</p><p className="mt-1 text-[11px] leading-relaxed text-fg-muted">{detail}</p></div>
      </Card>
    </Link>
  );
}
