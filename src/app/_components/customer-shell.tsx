import { AppShell } from "./app-shell";

/** The customer's frame: shops, sending a package, and their orders. */
export function CustomerShell({ children }: { children: React.ReactNode }) {
  return (
    <AppShell
      area="Shop"
      homeHref="/shop"
      tabs={[
        { href: "/shop", label: "Shops" },
        { href: "/send", label: "Send a package" },
        { href: "/orders", label: "My orders" },
      ]}
    >
      {children}
    </AppShell>
  );
}
