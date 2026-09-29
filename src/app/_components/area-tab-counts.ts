import "server-only";
import type { Actor } from "@/modules/access";
import { countMyLiveSends, getRiderDashboard } from "@/modules/logistics/server";
import { countMyLiveOrders } from "@/modules/orders/server";
import { CUSTOMER_TABS, RIDER_TABS } from "./area-tabs";
import type { Tab } from "./tab-nav";

/** Tabs with "(n)" counts. A count that can't be worked out is simply left off. */
const safe = (p: Promise<number>) => p.catch(() => 0);

export async function customerTabs(actor: Actor | null): Promise<Tab[]> {
  if (!actor?.customerId) return CUSTOMER_TABS;
  const [sends, orders] = await Promise.all([safe(countMyLiveSends(actor)), safe(countMyLiveOrders(actor))]);
  return CUSTOMER_TABS.map((t) => (t.href === "/send" ? { ...t, count: sends } : t.href === "/orders" ? { ...t, count: orders } : t));
}

/** Jobs: the jobs waiting (when online), or 1 for the job in hand. */
export async function riderTabs(actor: Actor | null): Promise<Tab[]> {
  if (!actor?.driverId) return RIDER_TABS;
  const jobs = await safe(getRiderDashboard(actor).then((d) => (d.activeJob ? 1 : d.openJobs.length)));
  return RIDER_TABS.map((t) => (t.href === "/rider" ? { ...t, count: jobs } : t));
}
