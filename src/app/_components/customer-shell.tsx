import { AppShell } from "./app-shell";
import { CUSTOMER_TABS } from "./area-tabs";

/** The customer's frame: shops, sending a package, and their orders. */
export function CustomerShell({ children }: { children: React.ReactNode }) {
  return (
    <AppShell
      area="Shop"
      homeHref="/shop"
      tabs={CUSTOMER_TABS}
    >
      {children}
    </AppShell>
  );
}
