import type { MoneyDto } from "@/platform/money";
import { format, fromDto } from "@/platform/money";

/** Where a rider's or business's money goes, and what is on its way. */
export function Withdrawal({ bank, withdrawing, where }: { bank: string | null; withdrawing: MoneyDto | null; where: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-[var(--radius-md)] bg-surface p-3 text-sm">
      {bank ? (
        <p>
          Withdraws to <span className="font-bold">{bank}</span>
        </p>
      ) : (
        <p className="text-fg-muted">No bank account added yet. They add it on their {where} tab to withdraw.</p>
      )}
      {withdrawing && <p className="font-bold text-warning">{format(fromDto(withdrawing))} on its way to their bank</p>}
    </div>
  );
}
