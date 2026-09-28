"use client";

import type { Route } from "next";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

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
  // Light up the tapped tab at once, before the new page has arrived.
  const [tapped, setTapped] = useState<{ href: string; from: string } | null>(null);
  const waitingFor = tapped && tapped.from === pathname ? tapped.href : null;
  return (
    <nav aria-label={label} className="-mb-px flex gap-1 overflow-x-auto">
      {tabs.map((t) => {
        const here =
          (t.exact ? pathname === t.href : pathname === t.href || pathname.startsWith(`${t.href}/`)) ||
          (t.alsoFor ?? []).some((p) => pathname === p || pathname.startsWith(`${p}/`));
        const active = waitingFor ? waitingFor === t.href : here;
        return (
          <Link
            onClick={() => {
              if (!here) setTapped({ href: t.href, from: pathname });
            }}
            key={t.href}
            href={t.href as Route}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ${
              active ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              {t.label}
              <Pending />
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

/** A small spinner on a tab while its page is on the way. Always rendered, so the tabs never jump. */
function Pending() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={`h-3 w-3 rounded-full border-2 border-current border-r-transparent ${pending ? "animate-spin opacity-100" : "opacity-0"} transition-opacity`}
    />
  );
}
