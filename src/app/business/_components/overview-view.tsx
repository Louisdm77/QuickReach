import type { Route } from "next";
import Link from "next/link";
import type { OrderStage } from "@/modules/orders";
import type { BusinessDashboard } from "@/modules/orders/server";
import { format, fromDto, type MoneyDto } from "@/platform/money";
import { Alert, Card } from "@/ui";
import { OrderStageBadge } from "../../_components/order-stage";
import { Stars } from "../../_components/stars";
import { DashboardIcon, iconTone, type DashboardIconName } from "./dashboard-icon";

const today = new Intl.DateTimeFormat("en-NG", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Lagos" });
const short = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const naira = (m: MoneyDto) => format(fromDto(m), "en-NG", { hideZeroMinor: true });

export type CurrentOrder = { reference: string; branchName: string | null; fulfillmentMethod: "delivery" | "pickup"; subtotal: MoneyDto; stage: OrderStage };

/** The Business home, drawn from already-loaded, already-authorised data. */
export function OverviewView({ base, business, assignedBranches, isOwner, dash, owed, current, now }: {
  base: string;
  business: { status: string; sellsOnMarketplace: boolean; usesLogistics: boolean };
  assignedBranches: string[];
  isOwner: boolean;
  dash: BusinessDashboard | null;
  owed: MoneyDto | null;
  /** Null when the viewer's role can't see orders. */
  current: CurrentOrder[] | null;
  now: Date;
}) {
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <p className="text-xs font-semibold text-fg-muted">{today.format(now)}</p>
        <h1 className="text-2xl font-extrabold tracking-tight">Overview</h1>
        {assignedBranches.length > 0 && (
          <p className="mt-1 inline-flex w-fit items-center gap-1.5 rounded-full bg-primary-soft px-3 py-1 text-xs font-bold text-primary">
            <DashboardIcon name="branches" className="h-3.5 w-3.5" />
            {assignedBranches.join(", ")} branch · figures for your branch only
          </p>
        )}
      </header>

      {business.status === "pending_verification" && (
        <Alert tone="info" title="Verification in progress">You can set up products and branches while Dehlivar reviews your business. Customers can order once it is approved.</Alert>
      )}

      <Attention base={base} dash={dash} />

      {business.sellsOnMarketplace && dash?.sales && (
        <section aria-labelledby="sales-h" className="flex flex-col gap-3">
          <SectionHeading id="sales-h" title="Sales" detail="Delivered orders, after Dehlivar's commission" href={`${base}/money` as Route} linkLabel="Money" />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
            <SalesTile label="Today" period={dash.sales.today} highlight />
            <SalesTile label="This week" period={dash.sales.week} />
            <SalesTile label="This month" period={dash.sales.month} />
          </div>
          {owed && (
            <Link href={`${base}/money` as Route} className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-bg px-4 py-3 text-sm shadow-sm transition hover:border-primary/40">
              <span className="flex items-center gap-2.5">
                <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${iconTone("wallet")}`}><DashboardIcon name="wallet" /></span>
                <span>
                  <span className="block font-bold">Owed to {assignedBranches.length > 0 ? "your branch" : "the business"}</span>
                  <span className="block text-xs text-fg-muted">Withdraw from the Money page once earnings have settled</span>
                </span>
              </span>
              <span className="shrink-0 font-extrabold tabular-nums">{naira(owed)}</span>
            </Link>
          )}
        </section>
      )}

      {business.sellsOnMarketplace && dash && (
        <section aria-labelledby="today-h" className="flex flex-col gap-3">
          <SectionHeading id="today-h" title="Orders right now" detail="Paid marketplace orders" href={`${base}/orders` as Route} linkLabel="All orders" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            <CountTile icon="orders" label="Placed today" value={dash.ordersPlacedToday} />
            <CountTile icon="clock" label="Waiting to accept" value={dash.waiting} urgent={dash.waiting > 0} href={`${base}/orders` as Route} />
            <CountTile icon="chef" label="Preparing" value={dash.preparing} href={`${base}/orders` as Route} />
            <CountTile icon="bike" label="Ready or on the way" value={dash.readyOrOnTheWay} href={`${base}/orders` as Route} />
          </div>
        </section>
      )}

      {business.usesLogistics && dash?.deliveries && (
        <section aria-labelledby="deliveries-h" className="flex flex-col gap-3">
          <SectionHeading id="deliveries-h" title="Deliveries" detail="Riders sent from your business" href={`${base}/deliveries` as Route} linkLabel="All deliveries" />
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            <CountTile icon="send" label="Active deliveries" value={dash.deliveries.active} href={`${base}/deliveries` as Route} />
            <CountTile icon="wallet" label="Waiting for payment" value={dash.deliveries.awaitingPayment} urgent={dash.deliveries.awaitingPayment > 0} href={`${base}/deliveries` as Route} />
          </div>
        </section>
      )}

      {business.sellsOnMarketplace && dash && dash.branches.length > 0 && (
        <section aria-labelledby="branches-h" className="flex flex-col gap-3">
          <SectionHeading id="branches-h" title="Branch performance" detail="Sales after commission" href={`${base}/branches` as Route} linkLabel="Branches" />
          <div className="overflow-hidden rounded-2xl border border-border bg-bg shadow-sm">
            <div className="grid gap-2 p-2 md:hidden">
              {dash.branches.map((b) => (
                <article key={b.branchId} className="rounded-xl border border-border bg-surface/60 p-3">
                  <h3 className="truncate text-sm font-extrabold">{b.branchName}</h3>
                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-fg-muted">Today</p>
                      <p className="truncate text-sm font-bold tabular-nums">{naira(b.today.sales)}</p>
                      <p className="text-xs text-fg-muted">{plural(b.today.orders, "order")}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-fg-muted">This week</p>
                      <p className="truncate text-sm font-bold tabular-nums">{naira(b.week.sales)}</p>
                      <p className="text-xs text-fg-muted">{plural(b.week.orders, "order")}</p>
                    </div>
                  </div>
                  <p className={`mt-2 border-t border-border pt-2 text-xs font-semibold ${b.waiting > 0 ? "text-danger" : "text-fg-muted"}`}>
                    {b.waiting} waiting
                  </p>
                </article>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[22rem] text-sm">
              <thead className="bg-surface text-left text-xs text-fg-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Branch</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Today</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">This week</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">Waiting</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {dash.branches.map((b) => (
                  <tr key={b.branchId}>
                    <th scope="row" className="px-4 py-3 text-left font-bold">{b.branchName}</th>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <span className="block font-semibold">{naira(b.today.sales)}</span>
                      <span className="block text-xs text-fg-muted">{plural(b.today.orders, "order")}</span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <span className="block font-semibold">{naira(b.week.sales)}</span>
                      <span className="block text-xs text-fg-muted">{plural(b.week.orders, "order")}</span>
                    </td>
                    <td className={`px-4 py-3 text-right font-bold tabular-nums ${b.waiting > 0 ? "text-danger" : "text-fg-muted"}`}>{b.waiting}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </section>
      )}

      {current !== null && (
        <section aria-labelledby="current-h" className="flex flex-col gap-3">
          <SectionHeading id="current-h" title="Current orders" detail="The latest orders still in progress" href={`${base}/orders` as Route} linkLabel="Manage orders" />
          {current.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border bg-bg p-5 text-sm text-fg-muted">No orders in progress. New paid orders will appear here, and you&apos;ll hear a sound when one arrives.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg shadow-sm">
              {current.map((o) => (
                <li key={o.reference}>
                  <Link href={`${base}/orders` as Route} className="flex items-center justify-between gap-3 p-3.5 transition hover:bg-surface">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold">{o.reference}</span>
                      <span className="mt-0.5 block truncate text-xs text-fg-muted">
                        {o.branchName ? `${o.branchName} · ` : ""}{o.fulfillmentMethod === "pickup" ? "Pickup" : "Delivery"} · {naira(o.subtotal)}
                      </span>
                    </span>
                    <OrderStageBadge stage={o.stage} who="business" fulfillmentMethod={o.fulfillmentMethod} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {business.sellsOnMarketplace && dash && (
        <section aria-labelledby="reviews-h" className="flex flex-col gap-3">
          <SectionHeading id="reviews-h" title="Customer reviews" detail={dash.rating.count > 0 ? `${plural(dash.rating.count, "review")} from customers` : "What customers say after delivery"} />
          {dash.rating.count === 0 || dash.rating.average === null ? (
            <p className="rounded-2xl border border-dashed border-border bg-bg p-5 text-sm text-fg-muted">No reviews yet. Customers can rate their order after it is delivered.</p>
          ) : (
            <Card className="flex flex-col gap-3 rounded-2xl border border-border bg-bg shadow-sm">
              <div className="flex items-center gap-3">
                <span className="text-3xl font-extrabold tabular-nums">{dash.rating.average.toFixed(1)}</span>
                <span className="flex flex-col"><Stars rating={dash.rating.average} /><span className="text-xs text-fg-muted">out of 5</span></span>
              </div>
              {dash.recentReviews.length > 0 && (
                <ul className="flex flex-col divide-y divide-border border-t border-border">
                  {dash.recentReviews.map((r, i) => (
                    <li key={i} className="flex flex-col gap-1 pt-3">
                      <span className="flex items-center justify-between gap-2"><Stars rating={r.rating} size="text-sm" /><span className="text-xs text-fg-muted">{short.format(r.at)}</span></span>
                      {r.comment && <span className="text-sm">{r.comment}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </section>
      )}

      <section aria-labelledby="tools-h" className="flex flex-col gap-3">
        <h2 id="tools-h" className="text-lg font-extrabold tracking-tight">Manage your business</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
          {business.sellsOnMarketplace && <Tool href={`${base}/orders` as Route} icon="orders" title="Orders" detail="Accept, prepare, hand over" />}
          {business.sellsOnMarketplace && <Tool href={`${base}/products` as Route} icon="products" title="Products" detail="Items, prices, availability" />}
          {business.usesLogistics && <Tool href={`${base}/deliveries` as Route} icon="send" title="Deliveries" detail="Request and track riders" />}
          <Tool href={`${base}/money` as Route} icon="wallet" title="Money" detail="Earnings, bank, withdrawals" />
          <Tool href={`${base}/branches` as Route} icon="branches" title="Branches" detail="Locations and opening hours" />
          {isOwner && <Tool href={`${base}/team` as Route} icon="team" title="Team" detail="Staff and their access" />}
        </div>
      </section>
    </div>
  );
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Only what needs action now; nothing when all is clear. */
function Attention({ base, dash }: { base: string; dash: BusinessDashboard | null }) {
  if (!dash) return null;
  const items: { href: Route; text: string }[] = [];
  if (dash.waiting > 0) items.push({ href: `${base}/orders` as Route, text: `${plural(dash.waiting, "paid order")} waiting for you to accept` });
  if (dash.deliveries && dash.deliveries.awaitingPayment > 0) items.push({ href: `${base}/deliveries` as Route, text: `${plural(dash.deliveries.awaitingPayment, "delivery")} waiting for payment before a rider is sent` });
  if (items.length === 0) return null;
  return (
    <section aria-label="Needs your attention" className="flex flex-col gap-2 rounded-2xl border border-danger/30 bg-danger/5 p-3">
      {items.map((item) => (
        <Link key={item.text} href={item.href} className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-1 text-sm font-bold">
          <span className="flex items-center gap-2 text-danger"><DashboardIcon name="alert" />{item.text}</span>
          <span className="shrink-0 text-primary">Open →</span>
        </Link>
      ))}
    </section>
  );
}

function SectionHeading({ id, title, detail, href, linkLabel }: { id: string; title: string; detail: string; href?: Route; linkLabel?: string }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div><h2 id={id} className="text-lg font-extrabold tracking-tight">{title}</h2><p className="mt-0.5 text-xs text-fg-muted">{detail}</p></div>
      {href && linkLabel && <Link href={href} className="flex min-h-11 shrink-0 items-center text-xs font-bold text-primary">{linkLabel} →</Link>}
    </div>
  );
}

function SalesTile({ label, period, highlight = false }: { label: string; period: { sales: MoneyDto; orders: number }; highlight?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 rounded-2xl border p-3 shadow-sm sm:p-4 ${highlight ? "border-transparent bg-brand-soft" : "border-border bg-bg"}`}>
      <p className="text-xs font-semibold text-fg-muted">{label}</p>
      <p className="truncate text-base font-extrabold tabular-nums tracking-tight sm:text-xl">{naira(period.sales)}</p>
      <p className="text-xs text-fg-muted">{plural(period.orders, "order")}</p>
    </div>
  );
}

function CountTile({ icon, label, value, urgent = false, href }: { icon: DashboardIconName; label: string; value: number; urgent?: boolean; href?: Route }) {
  const body = (
    <span className={`flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-2xl border p-3 shadow-sm transition ${urgent ? "border-danger/40 bg-danger/5" : "border-border bg-bg"} ${href ? "hover:border-primary/40" : ""}`}>
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${urgent ? "bg-danger/10 text-danger" : iconTone(icon)}`}><DashboardIcon name={icon} className="h-4.5 w-4.5" /></span>
      <span className="min-w-0">
        <span className="block text-xl font-extrabold leading-tight tabular-nums">{value}</span>
        <span className="block text-xs font-semibold leading-snug text-fg-muted">{label}</span>
      </span>
    </span>
  );
  // The tile fills its grid cell by stretching (flex), not by height: 100%, which
  // some iPhone versions measured against the whole page, making tiles huge.
  return href ? <Link href={href} className="flex">{body}</Link> : <div className="flex">{body}</div>;
}

function Tool({ href, icon, title, detail }: { href: Route; icon: DashboardIconName; title: string; detail: string }) {
  return (
    <Link href={href} className="flex min-h-[4.5rem] items-center gap-3 rounded-2xl border border-border bg-bg p-3 shadow-sm transition hover:border-primary/40">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconTone(icon)}`}><DashboardIcon name={icon} /></span>
      <span className="min-w-0">
        <span className="block text-sm font-extrabold">{title}</span>
        <span className="block text-xs leading-snug text-fg-muted">{detail}</span>
      </span>
    </Link>
  );
}
