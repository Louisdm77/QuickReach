import { CustomerShell } from "../_components/customer-shell";

export default function SendLayout({ children }: LayoutProps<"/send">) {
  return <CustomerShell>{children}</CustomerShell>;
}
