import Link from "next/link";
import type { AccountRole } from "@/modules/identity/server";
import { buttonClasses, Card } from "@/ui";

const TEXT: Record<AccountRole, { what: string; home: "/ops" | "/home" | "/rider" | "/shop"; label: string }> = {
  staff: { what: "a QuickReach admin account", home: "/ops", label: "Go to admin" },
  business: { what: "a business account", home: "/home", label: "Go to your business" },
  rider: { what: "a rider account", home: "/rider", label: "Go to rider page" },
  customer: { what: "a shopping account", home: "/shop", label: "Go to the shop" },
};

/** Shown when someone tries to take a second role on the same account. */
export function WrongAccount({ role, wanted }: { role: AccountRole; wanted: string }) {
  const t = TEXT[role];
  return (
    <Card className="flex flex-col gap-3">
      <h1 className="text-xl font-bold">This is {t.what}</h1>
      <p className="text-fg-muted">
        Each account can only be one thing. To {wanted}, sign out and create a new account with a different email.
      </p>
      <Link href={t.home} className={buttonClasses("primary")}>
        {t.label}
      </Link>
    </Card>
  );
}
