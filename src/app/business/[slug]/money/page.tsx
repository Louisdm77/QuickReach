import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { decide } from "@/modules/access";
import { getActor } from "@/modules/identity/server";
import { getBusinessOverview } from "@/modules/organizations/server";
import { getBusinessEarnings } from "@/modules/payments/server";
import { isAppError } from "@/platform/errors";
import { format, fromDto } from "@/platform/money";
import { Alert } from "@/ui";
import { loadPayoutPanel, PayoutPanel } from "../../../_components/payout-panel";

export const metadata: Metadata = { title: "Money" };

const day = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const STATUS: Record<string, string> = {
  pending: "Waiting for you",
  confirmed: "Getting ready",
  preparing: "Getting ready",
  ready: "With the rider",
  fulfilled: "Delivered",
  cancelled: "Cancelled (refunded)",
  refunded: "Refunded",
};

/** What customers paid for the business's items, and what Dehlivar has sent them. */
export default async function BusinessMoneyPage({ params }: PageProps<"/business/[slug]/money">) {
  const { slug } = await params;
  const actor = await getActor();
  if (!actor) return null;
  const business = await getBusinessOverview(actor, slug).catch((error: unknown) => {
    if (isAppError(error) && error.kind === "not_found") notFound();
    throw error;
  });
  let money;
  let panel: Awaited<ReturnType<typeof loadPayoutPanel>> | null = null;
  let panelWho: { kind: "organization"; organizationId: string; slug: string } | { kind: "branch"; organizationId: string; branchId: string; slug: string } | null = null;
  let canManageBranchBank = false;
  let canWithdrawBranchFunds = false;
  const membership = actor.memberships.find((m) => m.organizationId === business.id);
  try {
    money = await getBusinessEarnings(actor, business.id);
    if (membership?.branchIds?.length === 1) {
      const branchId = membership.branchIds[0]!;
      panel = await loadPayoutPanel(actor, { kind: "branch", organizationId: business.id, branchId });
      panelWho = { kind: "branch", organizationId: business.id, branchId, slug: business.slug };
      canManageBranchBank = membership.role === "branch_manager";
      canWithdrawBranchFunds = decide(actor, "settlements.withdraw", { organizationId: business.id, branchId }).allowed;
    } else if (membership?.role === "owner") {
      panel = await loadPayoutPanel(actor, { kind: "organization", organizationId: business.id });
      panelWho = { kind: "organization", organizationId: business.id, slug: business.slug };
    }
  } catch {
    return <Alert tone="info">Your role in this business doesn&apos;t include money.</Alert>;
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Money</h1>
        <p className="text-fg-muted">
          {money.commissionPercent > 0
            ? `When customers order from your shop, you get the price of your items less Dehlivar's ${money.commissionPercent}% commission. The amounts below are what you receive.`
            : "When customers order from your shop, you get the full price of your items. Dehlivar keeps only the delivery fee."}{" "}
          Once an order is delivered, its earnings are assigned to the branch that fulfilled it. Authorized branch users can withdraw to that branch&apos;s bank account.
        </p>
      </div>

      {panel && panelWho && <PayoutPanel data={panel} who={panelWho} canManageBank={canManageBranchBank || panelWho.kind === "organization"} canWithdrawFunds={canWithdrawBranchFunds || panelWho.kind === "organization"} />}

      <section className="flex flex-col gap-2" aria-labelledby="outlet-balances-h">
        <h2 id="outlet-balances-h" className="font-semibold">Outlet balances</h2>
        <p className="text-sm text-fg-muted">{membership?.branchIds ? "Your assigned outlet" : "Balances across the business. Branch withdrawals are handled by each branch manager."}</p>
        <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg text-sm">
          {money.branchBalances.map((branch) => (
            <li key={branch.branchId} className="flex items-center justify-between gap-3 p-3">
              <span className="font-medium">{branch.branchName}</span>
              <span className="font-bold tabular-nums">{format(fromDto(branch.owed))}</span>
            </li>
          ))}
        </ul>
        {membership?.branchIds === null && <p className="text-xs text-fg-muted">Total owed across outlets and any pre-branch legacy balance: {format(fromDto(money.owed))}</p>}
      </section>

      <dl className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-4">
          <dt className="text-sm text-fg-muted">On the way</dt>
          <dd className="text-xl font-bold tabular-nums">{format(fromDto(money.onTheWay))}</dd>
          <dd className="text-xs text-fg-muted">Yours once delivered</dd>
        </div>
        <div className="flex flex-col gap-1 rounded-[var(--radius-md)] border border-border bg-bg p-4">
          <dt className="text-sm text-fg-muted">Sold this week</dt>
          <dd className="text-xl font-bold tabular-nums">{format(fromDto(money.salesThisWeek))}</dd>
          <dd className="text-xs text-fg-muted">Delivered since Monday</dd>
        </div>
      </dl>

      <section className="flex flex-col gap-2" aria-labelledby="sales-h">
        <h2 id="sales-h" className="font-semibold">
          Sales
        </h2>
        {money.sales.length === 0 ? (
          <p className="text-sm text-fg-muted">No sales yet. Add products and open your shop on the Products tab.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg text-sm">
            {money.sales.map((s) => (
              <li key={s.reference} className="flex items-center justify-between gap-3 p-3">
                <span className="flex flex-col">
                  <span className="font-medium">{s.reference}</span>
                  <span className="text-fg-muted">
                    {day.format(s.at)} · {STATUS[s.status] ?? s.status}
                  </span>
                </span>
                <span className={`font-bold tabular-nums ${s.status === "cancelled" || s.status === "refunded" ? "text-fg-muted line-through" : ""}`}>
                  {format(fromDto(s.items))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

    </>
  );
}
