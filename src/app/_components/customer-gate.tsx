import "server-only";
import type { Actor } from "@/modules/access";
import { getAccountRole, getActor, requireSession } from "@/modules/identity/server";
import { db } from "@/platform/db";
import { Card } from "@/ui";
import { becomeCustomerAction } from "../shop/actions";
import { ActionButton } from "./action-button";
import { WrongAccount } from "./wrong-account";

/**
 * Customer pages: returns the customer's actor, or what to show instead
 * (a "start shopping" button for new accounts, or a note that this account is
 * already something else).
 */
export async function customerOrGate(next: string): Promise<{ actor: Actor; gate?: undefined } | { actor?: undefined; gate: React.ReactNode }> {
  const session = await requireSession(next);
  const role = await getAccountRole(db(), session.userId);
  if (role === "customer") {
    const actor = await getActor();
    if (actor?.customerId) return { actor };
  }
  if (role && role !== "customer") return { gate: <WrongAccount role={role} wanted="order from shops" /> };
  return {
    gate: (
      <Card className="flex flex-col gap-3">
        <h1 className="text-xl font-bold">Order from shops near you</h1>
        <p className="text-fg-muted">Buy from businesses in your city and a QuickReach rider brings it to your door. You pay online when you order.</p>
        <ActionButton action={becomeCustomerAction} hidden={{}} label="Start shopping" pendingLabel="Setting up..." />
      </Card>
    ),
  };
}
