import { CustomerShell } from "../_components/customer-shell";

export default function AddressLayout({ children }: LayoutProps<"/address">) {
  return <CustomerShell>{children}</CustomerShell>;
}
