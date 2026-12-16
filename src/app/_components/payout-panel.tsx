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

/** Balance, bank account, withdrawal controls, and payment history. */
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
  canWithdrawFunds = who.kind !== "branch",
}: {
  data: Awaited<ReturnType<typeof loadPayoutPanel>>;
  who: { kind: "driver" } | { kind: "organization"; organizationId: string; slug: string } | { kind: "branch"; organizationId: string; branchId: string; slug: string };
  canManageBank?: boolean;
  canWithdrawFunds?: boolean;
}) {
  const available = fromDto(summary.available);
  const pendingSettlement = fromDto(summary.pendingSettlement);
  const onTheWay = fromDto(summary.onTheWay);
  const minimum = fromDto(summary.minimum);
  const eligible = enabled && canWithdrawFunds && hasPin && Boolean(account)
    && available.amountMinor >= minimum.amountMinor && onTheWay.amountMinor === 0n;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="balance-h">
      <Card className="flex flex-col gap-4 border border-primary/25 shadow-sm">
        <div>
          <h2 id="balance-h" className="text-sm font-semibold text-fg-muted">
            {who.kind === "driver" ? "Withdrawable balance" : who.kind === "branch" ? "Branch withdrawable balance" : "Business withdrawable balance"}
          </h2>
          <p className="mt-1 text-3xl font-extrabold tabular-nums">{format(available)}</p>
          <p className="mt-1 text-xs text-fg-muted">Only cleared earnings are available for withdrawal.</p>
          {pendingSettlement.amountMinor > 0n && (
            <div className="mt-3 rounded-xl bg-surface p-3 text-sm">
              <p className="font-semibold">Pending settlement · {format(pendingSettlement)}</p>
              <p className="mt-1 text-fg-muted">
                {who.kind === "driver" ? "Available to withdraw 24 hours after each delivery is completed." : "Available to withdraw 24 hours after each order is delivered."}
              </p>
            </div>
          )}
          {onTheWay.amountMinor > 0n && <p className="mt-2 text-sm font-medium text-warning">{format(onTheWay)} is already on its way to your bank.</p>}
        </div>

        {!enabled ? (
          <p className="rounded-xl bg-surface p-3 text-sm text-fg-muted">Bank withdrawals are not enabled yet. Your balance remains recorded safely in Dehlivar.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {account ? (
              <div className="rounded-xl bg-surface p-3 text-sm">
                <p className="text-xs text-fg-muted">Withdrawal destination</p>
                <p className="mt-1 font-semibold">{account.accountName} · {account.bankName} ••••{account.last4}</p>
              </div>
            ) : (
              <p className="text-sm font-medium">Add and verify a bank account before withdrawing.</p>
            )}
            {canManageBank && (banks.length > 0 ? (
              <BankAccountForm action={saveBankAccountAction.bind(null, who)} banks={banks} hasAccount={Boolean(account)} />
            ) : (
              <p className="text-sm text-danger">We couldn&apos;t load the list of banks. Please refresh the page.</p>
            ))}
            {!canManageBank && !account && <p className="text-sm text-fg-muted">Ask your branch manager to add the branch bank account.</p>}

            {canWithdrawFunds && <WithdrawalPinForm action={saveWithdrawalPinAction.bind(null, who)} hasPin={hasPin} />}

            {canWithdrawFunds ? (
              <>
                <WithdrawForm
                  action={withdrawAction.bind(null, who, available.currency)}
                  available={toMajorString(available).replace(/\.00$/, "")}
                  disabled={!eligible}
                />
                {!eligible && (
                  <div className="rounded-xl border border-border bg-bg p-3 text-sm text-fg-muted">
                    {!account ? "Add a verified bank account to unlock withdrawals." :
                      !hasPin ? "Set your personal six-digit withdrawal PIN to continue." :
                      onTheWay.amountMinor > 0n ? "You can make another withdrawal after the current transfer is completed." :
                      "Withdrawals start at " + format(minimum, "en-NG", { hideZeroMinor: true }) + ". Your available balance must reach this amount."}
                  </div>
                )}
              </>
            ) : (
              <div className="rounded-xl border border-border bg-bg p-3 text-sm text-fg-muted">
                Your role can view this balance but cannot withdraw it.
              </div>
            )}
          </div>
        )}
      </Card>

      {history.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-semibold">Withdrawal history</h3>
          <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg text-sm">
            {history.map((w) => (
              <li key={w.id} className="flex items-start justify-between gap-3 p-3">
                <span className="flex flex-col">
                  <span className="font-medium">{day.format(w.at)}</span>
                  <span className={STATUS[w.status]?.[1] ?? "text-fg-muted"}>{STATUS[w.status]?.[0] ?? w.status}</span>
                  {w.branchName && <span className="text-fg-muted">Branch: {w.branchName}</span>}
                  {w.to && <span className="text-fg-muted">To {w.to}</span>}
                  {w.note && <span className="text-fg-muted">Bank transfer by Dehlivar: {w.note}</span>}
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
