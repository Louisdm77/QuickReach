import { CustomerShell } from "../_components/customer-shell";

export default function OrdersLayout({ children }: LayoutProps<"/orders">) {
  return <CustomerShell>{children}</CustomerShell>;
}
