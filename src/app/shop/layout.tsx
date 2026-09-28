import { CustomerShell } from "../_components/customer-shell";

export default function ShopLayout({ children }: LayoutProps<"/shop">) {
  return <CustomerShell>{children}</CustomerShell>;
}
