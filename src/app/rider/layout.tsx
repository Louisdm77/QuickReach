import { AppShell } from "../_components/app-shell";

/** Every rider page uses the same frame. */
export default function RiderLayout({ children }: LayoutProps<"/rider">) {
  return (
    <AppShell area="Rider" homeHref="/rider">
      {children}
    </AppShell>
  );
}
