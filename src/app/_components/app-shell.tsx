import type { Route } from "next";
import Link from "next/link";
import { Logo } from "@/ui";
import { BottomTabs, type Tab, TabNav } from "./tab-nav";

export { Logo } from "@/ui";

export type Area = "Admin" | "Business" | "Rider" | "Shop";

const AREA_STYLE: Record<Area, string> = {
  Admin: "bg-fg text-bg",
  Business: "bg-primary-soft text-primary",
  Rider: "bg-accent text-accent-fg",
  Shop: "bg-accent text-accent-fg",
};

/** Areas with up to this many tabs get the phone tab bar at the bottom. */
const BOTTOM_BAR_MAX = 5;

/**
 * The frame every signed-in area uses: logo, which area you are in, your
 * account, then the area's tabs (along the top on wide screens; as an app-style
 * bar at the bottom on phones). Signing out is on the account page.
 */
export function AppShell({
  area,
  homeHref,
  title,
  tabs,
  wide = false,
  children,
}: {
  area?: Area;
  homeHref: string;
  /** Shown under the logo, for example the business name. */
  title?: React.ReactNode;
  tabs?: Tab[];
  wide?: boolean;
  children: React.ReactNode;
}) {
  const width = wide ? "max-w-6xl" : "max-w-2xl";
  const bottomBar = Boolean(tabs && tabs.length <= BOTTOM_BAR_MAX && tabs.every((t) => t.icon));
  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface">
      <header className="sticky top-0 z-10 border-b border-border bg-bg/95 backdrop-blur">
        <div className={`mx-auto flex w-full ${width} items-center justify-between gap-3 px-4 py-2.5`}>
          <div className="flex min-w-0 items-center gap-2.5">
            <Logo href={homeHref} />
            {area && <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide ${AREA_STYLE[area]}`}>{area}</span>}
          </div>
          <Link
            href="/account"
            aria-label="Account"
            className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-border px-3 text-sm font-bold text-fg hover:border-fg/40"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2" aria-hidden>
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c0-4 4-6 8-6s8 2 8 6" strokeLinecap="round" />
            </svg>
            <span className="hidden sm:inline">Account</span>
          </Link>
        </div>
        {(title || tabs) && (
          <div className={`mx-auto w-full ${width} px-4`}>
            {title && <div className={`font-display truncate text-xl font-extrabold ${bottomBar ? "pb-2 lg:pb-1" : "pb-1"}`}>{title}</div>}
            {tabs && <TabNav tabs={tabs} label={`${area ?? "Main"} sections`} hideOnPhone={bottomBar} />}
          </div>
        )}
      </header>
      <main className={`mx-auto flex w-full ${width} flex-1 flex-col gap-5 px-4 pt-5 ${bottomBar ? "pb-28 lg:pb-8" : "pb-8"}`}>{children}</main>
      {bottomBar && tabs && <BottomTabs tabs={tabs} label={`${area ?? "Main"} sections`} />}
    </div>
  );
}

/** A page heading with an optional line under it. */
export function PageTitle({ children, sub, back }: { children: React.ReactNode; sub?: React.ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="flex flex-col gap-1.5">
      {back && (
        <Link href={back.href as Route} className="flex w-fit items-center gap-1 text-sm font-bold text-primary">
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 18 9 12l6-6" />
          </svg>
          {back.label}
        </Link>
      )}
      <h1 className="text-[28px] leading-tight">{children}</h1>
      {sub && <div className="text-fg-muted">{sub}</div>}
    </div>
  );
}
