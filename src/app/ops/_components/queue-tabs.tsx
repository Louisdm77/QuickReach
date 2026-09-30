import Link from "next/link";
import type { Route } from "next";

export function QueueTabs({
  base,
  view,
  pendingCount,
  pendingLabel = "Waiting for review",
  reviewedLabel = "Recently reviewed",
}: {
  base: string;
  view: "pending" | "reviewed";
  pendingCount: number | null;
  pendingLabel?: string;
  reviewedLabel?: string;
}) {
  const tab = (key: "pending" | "reviewed", label: string) => (
    <Link
      href={(key === "pending" ? base : `${base}?view=reviewed`) as Route}
      aria-current={view === key ? "page" : undefined}
      className={`rounded-full px-3 py-1 text-sm ${view === key ? "bg-fg text-bg" : "border border-border text-fg-muted hover:text-fg"}`}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex gap-2">
      {tab("pending", pendingCount === null ? pendingLabel : `${pendingLabel} (${pendingCount})`)}
      {tab("reviewed", reviewedLabel)}
    </div>
  );
}
