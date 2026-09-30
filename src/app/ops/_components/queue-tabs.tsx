import type { Route } from "next";
import Link from "next/link";

/**
 * Which tab an admin list opens on. A tab the person picked (in the address)
 * wins; otherwise the tab with the most in it, so the page never opens on an
 * empty or near-empty tab while another has the work. Ties go to the first tab.
 */
export function chooseTab<K extends string>(picked: unknown, counts: Record<K, number>, order: readonly K[]): K {
  if (typeof picked === "string" && (order as readonly string[]).includes(picked)) return picked as K;
  let best = order[0]!;
  for (const key of order) if (counts[key] > counts[best]) best = key;
  return best;
}

/** Tabs with their counts. Each tab links to itself explicitly, so switching always works. */
export function CountTabs<K extends string>({ base, current, tabs }: { base: string; current: K; tabs: { key: K; label: string; count: number }[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={`${base}?view=${t.key}` as Route}
          aria-current={current === t.key ? "page" : undefined}
          className={`rounded-full px-3 py-1 text-sm ${current === t.key ? "bg-fg text-bg" : "border border-border text-fg-muted hover:text-fg"}`}
        >
          {t.label} ({t.count})
        </Link>
      ))}
    </div>
  );
}
