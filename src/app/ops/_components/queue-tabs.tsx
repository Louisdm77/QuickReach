import Link from "next/link";
import type { Route } from "next";

export type QueueView = "pending" | "reviewed";

/**
 * Which tab to open. A tab the person chose is kept; otherwise the one with
 * the most in it opens first (so an empty "waiting" list isn't what they land
 * on), and they can switch.
 */
export function fullestTab<K extends string>(chosen: string | string[] | undefined, counts: Record<K, number>, order: readonly K[]): K {
  if (typeof chosen === "string" && (order as readonly string[]).includes(chosen)) return chosen as K;
  return order.reduce((best, k) => (counts[k] > counts[best] ? k : best), order[0]!);
}

export function QueueTabs({
  base,
  view,
  pendingCount,
  reviewedCount,
  pendingLabel = "Waiting for review",
  reviewedLabel = "Recently reviewed",
}: {
  base: string;
  view: QueueView;
  pendingCount: number;
  reviewedCount: number;
  pendingLabel?: string;
  reviewedLabel?: string;
}) {
  const tab = (key: QueueView, label: string, count: number) => (
    <Link
      href={`${base}?view=${key}` as Route}
      aria-current={view === key ? "page" : undefined}
      className={`rounded-full px-3 py-1 text-sm ${view === key ? "bg-fg text-bg" : "border border-border text-fg-muted hover:text-fg"}`}
    >
      {label} ({count})
    </Link>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {tab("reviewed", reviewedLabel, reviewedCount)}
      {tab("pending", pendingLabel, pendingCount)}
    </div>
  );
}
