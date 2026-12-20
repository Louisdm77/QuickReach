import { getActor } from "@/modules/identity/server";
import { AppShell } from "./app-shell";
import { customerTabs } from "./area-tab-counts";
import { helpCount } from "./help-count";

/** The customer's frame: home, sending a package, orders and account, with counts of things on their way. */
export async function CustomerShell({ children }: { children: React.ReactNode }) {
  const actor = await getActor();
  const [tabs, help] = await Promise.all([customerTabs(actor), helpCount(actor?.userId)]);
  return (
    <AppShell area="Customer" homeHref="/shop" tabs={tabs} helpCount={help}>
      {children}
    </AppShell>
  );
}
