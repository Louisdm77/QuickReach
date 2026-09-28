import { AppShell } from "../_components/app-shell";

/** The customer's frame: shops to order from, and their orders. */
export default function OrdersLayout({ children }: LayoutProps<"/orders">) {
  return (
    <AppShell
      area="Shop"
      homeHref="/shop"
      tabs={[
        { href: "/shop", label: "Shops" },
        { href: "/orders", label: "My orders" },
      ]}
    >
      {children}
    </AppShell>
  );
}
