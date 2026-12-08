import type { Actor } from "@/modules/access";
import { bankList, getPayoutAccount, hasWithdrawalPin, listWithdrawals, type PayoutOwner, payoutSummary } from "@/modules/payments/server";
import { format, fromDto, toMajorString } from "@/platform/money";
import { paystackConfigured } from "@/platform/paystack";
import { Card } from "@/ui";
import { saveBankAccountAction, saveWithdrawalPinAction, withdrawAction } from "../_lib/withdraw-actions";
import { BankAccountForm, WithdrawalPinForm, WithdrawForm } from "./payout-forms";

const day = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const STATUS: Record<string, [string, string]> = {
  processing: ["On its way", "text-warning"],
  paid: ["Sent", "text-success"],
  failed: ["Failed, money returned to your balance", "text-danger"],
  reversed: ["Returned by the bank, money back in your balance", "text-danger"],
};

/**
 * "Your balance": what Deliverr owes, the bank account, withdrawing, and
 * past payments. Used by riders (Earnings) and businesses (Money).
 */
export async function loadPayoutPanel(actor: Actor, owner: PayoutOwner) {
  const enabled = paystackConfigured();
  const [summary, account, history, banks, hasPin] = await Promise.all([
    payoutSummary(actor, owner),
    getPayoutAccount(actor, owner),
    listWithdrawals(actor, owner),
    enabled ? bankList() : Promise.resolve([]),
    hasWithdrawalPin(actor),
  ]);
  return { summary, account, history, banks, enabled, hasPin };
}

export function PayoutPanel({
  data: { summary, account, history, banks, enabled, hasPin },
  who,
  canManageBank = who.kind !== "branch",
}: {
  data: Awaited<ReturnType<typeof loadPayoutPanel>>;
  who: { kind: "driver" } | { kind: "organization"; organizationId: string; slug: string } | { kind: "branch"; organizationId: string; branchId: string; slug: string };
  canManageBank?: boolean;
}) {
  const available = fromDto(summary.available);
  const pendingSettlement = fromDto(summary.pendingSettlement);
  const minimum = fromDto(summary.minimum);
  const canWithdraw = enabled && hasPin && account && available.amountMinor >= minimum.amountMinor && fromDto(summary.onTheWay).amountMinor === 0n;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="balance-h">
      <Card className="flex flex-col gap-4 border-2 border-primary">
        <div>
          <h2 id="balance-h" className="text-sm text-fg-muted">
            {who.kind === "driver" ? "Withdrawable balance" : who.kind === "branch" ? "Branch balance" : "Legacy business balance"}
          </h2>
          <p className="text-3xl font-extrabold tabular-nums">{format(available)}</p>
          {who.kind === "driver" && pendingSettlement.amountMinor > 0n && (
            <div className="mt-2 rounded-[var(--radius-md)] bg-surface p-3 text-sm">
              <p className="font-semibold">Pending settlement · {format(pendingSettlement)}</p>
              <p className="mt-1 text-fg-muted">Available to withdraw 24 hours after each delivery is completed.</p>
            </div>
          )}
          {fromDto(summary.onTheWay).amountMinor > 0n && <p className="text-sm text-warning">{format(fromDto(summary.onTheWay))} on its way to your bank</p>}
        </div>

        {!enabled ? (
          <p className="text-sm text-fg-muted">Withdrawing to your bank isn&apos;t switched on yet. Deliverr pays you by bank transfer in the meantime.</p>
        ) : (
          <>
            {account ? (
              <div className="rounded-[var(--radius-md)] bg-surface p-3 text-sm">
                <p className="text-fg-muted">Money goes to</p>
                <p className="font-semibold">
                  {account.accountName} · {account.bankName} ••••{account.last4}
                </p>
              </div>
            ) : (
              <p className="text-sm font-medium">Add your bank account to withdraw your money.</p>
            )}
            {canManageBank && (banks.length > 0 ? (
              <BankAccountForm action={saveBankAccountAction.bind(null, who)} banks={banks} hasAccount={Boolean(account)} />
            ) : (
              <p className="text-sm text-danger">We couldn&apos;t load the list of banks. Please refresh the page.</p>
            ))}
            {!canManageBank && !account && <p className="text-sm text-fg-muted">Ask your branch manager to add the branch bank account.</p>}
            <WithdrawalPinForm action={saveWithdrawalPinAction.bind(null, who)} hasPin={hasPin} />
            {canWithdraw ? (
              <WithdrawForm action={withdrawAction.bind(null, who, available.currency)} available={toMajorString(available).replace(/\.00$/, "")} />
            ) : (
              hasPin && account &&
              fromDto(summary.onTheWay).amountMinor === 0n && (
                <p className="text-sm text-fg-muted">You can withdraw once your withdrawable balance is at least {format(minimum, "en-NG", { hideZeroMinor: true })}.</p>
              )
            )}
          </>
        )}
      </Card>

      {history.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-semibold">Money sent to you</h3>
          <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg text-sm">
            {history.map((w) => (
              <li key={w.id} className="flex items-start justify-between gap-3 p-3">
                <span className="flex flex-col">
                  <span className="font-medium">{day.format(w.at)}</span>
                  <span className={STATUS[w.status]?.[1] ?? "text-fg-muted"}>{STATUS[w.status]?.[0] ?? w.status}</span>
                  {w.to && <span className="text-fg-muted">To {w.to}</span>}
                  {w.note && <span className="text-fg-muted">Bank transfer by Deliverr: {w.note}</span>}
                </span>
                <span className="font-bold tabular-nums">{format(fromDto(w.amount))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
