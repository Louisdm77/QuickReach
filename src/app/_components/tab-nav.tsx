"use client";

import type { Route } from "next";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

/** Line icons for the tab bar (24px, drawn with the current text colour). */
const ICONS = {
  home: "M3 11 12 4l9 7v9h-6v-6H9v6H3Z",
  send: "M4 7h11v10H4ZM15 10h3l2 3v4h-5M7 20a2 2 0 1 0 0-.1M17 20a2 2 0 1 0 0-.1",
  orders: "M6 3h12v18l-3-2-3 2-3-2-3 2ZM9 8h6M9 12h6",
  shop: "M4 9h16l-1.5 11h-13ZM8 9a4 4 0 0 1 8 0",
  jobs: "M5 18a2 2 0 1 0 0-.1M19 18a2 2 0 1 0 0-.1M5 18h4l3-6h4l3 6M12 12l-2-4H7",
  history: "M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2",
  wallet: "M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 7l12-4v4M16 13h2",
  products: "M4 8 12 4l8 4v8l-8 4-8-4ZM4 8l8 4 8-4M12 12v8",
  branches: "M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5",
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0",
} as const;
export type TabIcon = keyof typeof ICONS;

export type Tab = {
  href: string;
  label: string;
  /** Shown in the phone tab bar. */
  icon?: TabIcon;
  /** Things waiting for this person here (new orders, jobs...), shown as "Orders (2)". */
  count?: number;
  /** Match only this exact path (for "home" tabs)... */
  exact?: boolean;
  /** ...plus these sub-paths. */
  alsoFor?: string[];
};

/** Which tab is current; the tapped one lights up at once, before its page arrives. */
function useActiveTab(tabs: Tab[]) {
  const pathname = usePathname();
  const [tapped, setTapped] = useState<{ href: string; from: string } | null>(null);
  const waitingFor = tapped && tapped.from === pathname ? tapped.href : null;
  return tabs.map((t) => {
    const here =
      (t.exact ? pathname === t.href : pathname === t.href || pathname.startsWith(`${t.href}/`)) ||
      (t.alsoFor ?? []).some((p) => pathname === p || pathname.startsWith(`${p}/`));
    return {
      tab: t,
      active: waitingFor ? waitingFor === t.href : here,
      onClick: () => {
        if (!here) setTapped({ href: t.href, from: pathname });
      },
    };
  });
}

/** The tabs under the page header (wider screens, and areas with many tabs). */
export function TabNav({ tabs, label, hideOnPhone = false }: { tabs: Tab[]; label: string; hideOnPhone?: boolean }) {
  const items = useActiveTab(tabs);
  return (
    <nav aria-label={label} className={`-mb-px gap-1 overflow-x-auto ${hideOnPhone ? "hidden lg:flex" : "flex"}`}>
      {items.map(({ tab: t, active, onClick }) => (
        <Link
          onClick={onClick}
          key={t.href}
          href={t.href as Route}
          aria-current={active ? "page" : undefined}
          className={`whitespace-nowrap border-b-[3px] px-3 py-3 text-sm font-bold ${active ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg"}`}
        >
          <span className="inline-flex items-center gap-1.5">
            {t.label}
            <Count n={t.count} />
            <Pending />
          </span>
        </Link>
      ))}
    </nav>
  );
}

/**
 * Written out in full so the stylesheet includes them. (No inline styles: the
 * security policy blocks them, which once made this bar stack up vertically.)
 */
const COLUMNS: Record<number, string> = { 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4", 5: "grid-cols-5" };

/** The app-style tab bar fixed to the bottom of phone screens, where the thumb is. */
export function BottomTabs({ tabs, label }: { tabs: Tab[]; label: string }) {
  const items = useActiveTab(tabs);
  return (
    <nav
      aria-label={label}
      className={`fixed inset-x-0 bottom-0 z-20 grid border-t border-border bg-bg/95 px-1 pb-[max(env(safe-area-inset-bottom),8px)] pt-1.5 backdrop-blur lg:hidden ${COLUMNS[tabs.length] ?? "grid-cols-5"}`}
    >
      {items.map(({ tab: t, active, onClick }) => (
        <Link
          onClick={onClick}
          key={t.href}
          href={t.href as Route}
          aria-current={active ? "page" : undefined}
          className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-sm)] px-1 text-[11px] font-bold ${active ? "text-primary" : "text-fg-muted"}`}
        >
          <span className={`relative flex h-8 w-14 items-center justify-center rounded-full transition ${active ? "bg-primary-soft" : ""}`}>
            <svg viewBox="0 0 24 24" className="h-6 w-6 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d={ICONS[t.icon ?? "home"]} />
            </svg>
            <span className="absolute -right-0.5 -top-0.5">
              <Pending />
            </span>
            {t.count ? (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-extrabold leading-none text-white" aria-hidden>
                {t.count > 99 ? "99+" : t.count}
              </span>
            ) : null}
          </span>
          <span className="max-w-full truncate">
            {t.label}
            <Count n={t.count} />
          </span>
        </Link>
      ))}
    </nav>
  );
}

/** "(2)" beside a tab's name when things are waiting there. */
function Count({ n }: { n: number | undefined }) {
  if (!n) return null;
  return (
    <span className="ml-0.5 text-danger" aria-label={`, ${n} waiting`}>
      ({n > 99 ? "99+" : n})
    </span>
  );
}

/** A small spinner on a tab while its page is on the way. Always rendered, so the tabs never jump. */
function Pending() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={`block h-3 w-3 rounded-full border-2 border-current border-r-transparent ${pending ? "animate-spin opacity-100" : "opacity-0"} transition-opacity`}
    />
  );
}

/** The Help button in the header, with "(n)" when support has replied. */
export function HelpLink({ count }: { count?: number | undefined }) {
  return (
    <Link
      href="/help"
      aria-label={count ? `Help, ${count} new ${count === 1 ? "reply" : "replies"}` : "Help"}
      className="relative flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border border-border px-3 text-sm font-bold text-fg hover:border-fg/40 active:scale-95"
    >
      <HelpIcon />
      <span className="hidden sm:inline">
        Help
        {count ? <span className="ml-1 text-danger">({count > 99 ? "99+" : count})</span> : null}
      </span>
      {count ? (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-extrabold leading-none text-white sm:hidden" aria-hidden>
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}

function HelpIcon() {
  const { pending } = useLinkStatus();
  if (pending) return <span className="block h-5 w-5 animate-spin rounded-full border-2 border-primary border-r-transparent" aria-hidden />;
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 12a8 8 0 1 1 3.3 6.5L4 20l1.2-3.6A8 8 0 0 1 4 12Z" />
      <path d="M9.8 9.6a2.3 2.3 0 0 1 4.4.9c0 1.5-2.2 2-2.2 3.2M12 16.5v.01" />
    </svg>
  );
}

/** The Account button in the header: shows a spinner the moment it's tapped. */
export function AccountLink() {
  return (
    <Link
      href="/account"
      aria-label="Account"
      className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-border px-3 text-sm font-bold text-fg hover:border-fg/40 active:scale-95"
    >
      <AccountIcon />
      <span className="hidden sm:inline">Account</span>
    </Link>
  );
}

function AccountIcon() {
  const { pending } = useLinkStatus();
  if (pending) return <span className="block h-5 w-5 animate-spin rounded-full border-2 border-primary border-r-transparent" aria-hidden />;
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-6 8-6s8 2 8 6" strokeLinecap="round" />
    </svg>
  );
}

/** The bell: in-app notifications, with a red count of unread ones (hidden while the list is open). */
export function BellLink({ count }: { count: number }) {
  const onList = usePathname() === "/notifications";
  const shown = onList ? 0 : count;
  return (
    <Link
      href="/notifications"
      aria-label={shown ? `Notifications, ${shown} unread` : "Notifications"}
      className="relative flex h-11 min-w-11 items-center justify-center rounded-full border border-border px-3 text-fg hover:border-fg/40 active:scale-95"
    >
      <BellIcon />
      {shown ? (
        <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-extrabold leading-none text-white" aria-hidden>
          {shown > 99 ? "99+" : shown}
        </span>
      ) : null}
    </Link>
  );
}

function BellIcon() {
  const { pending } = useLinkStatus();
  if (pending) return <span className="block h-5 w-5 animate-spin rounded-full border-2 border-primary border-r-transparent" aria-hidden />;
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9Z" />
      <path d="M10 20a2 2 0 0 0 4 0" />
    </svg>
  );
}
