"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";

export type Tab = {
  href: string;
  label: string;
  /** Match only this exact path (for "home" tabs)... */
  exact?: boolean;
  /** ...plus these sub-paths. */
  alsoFor?: string[];
};

/** The tabs under the page header. The current one is highlighted. */
export function TabNav({ tabs, label }: { tabs: Tab[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="-mb-px flex gap-1 overflow-x-auto">
      {tabs.map((t) => {
        const active =
          (t.exact ? pathname === t.href : pathname === t.href || pathname.startsWith(`${t.href}/`)) ||
          (t.alsoFor ?? []).some((p) => pathname === p || pathname.startsWith(`${p}/`));
        return (
          <Link
            key={t.href}
            href={t.href as Route}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ${
              active ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
