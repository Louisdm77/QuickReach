import type { Route } from "next";
import Link from "next/link";
import { Logo } from "@/ui";
import { type Tab, TabNav } from "./tab-nav";

export { Logo } from "@/ui";

export type Area = "Admin" | "Business" | "Rider" | "Shop";

const AREA_STYLE: Record<Area, string> = {
  Admin: "bg-fg text-bg",
  Business: "bg-primary/10 text-primary",
  Rider: "bg-accent/20 text-fg",
  Shop: "bg-primary/10 text-primary",
};

/**
 * The frame every signed-in area uses: logo, which area you are in, your
 * account, then optional tabs. Signing out is on the account page. One look for admin, business and rider.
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
  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface">
      <header className="border-b border-border bg-bg">
        <div className={`mx-auto flex w-full ${width} items-center justify-between gap-3 px-4 py-3`}>
          <div className="flex min-w-0 items-center gap-3">
            <Logo href={homeHref} />
            {area && <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide ${AREA_STYLE[area]}`}>{area}</span>}
          </div>
          <Link
            href="/account"
            className="flex items-center gap-2 rounded-[var(--radius-md)] px-3 py-2 text-sm font-medium text-fg-muted hover:bg-surface hover:text-fg"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2" aria-hidden>
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c0-4 4-6 8-6s8 2 8 6" strokeLinecap="round" />
            </svg>
            Account
          </Link>
        </div>
        {(title || tabs) && (
          <div className={`mx-auto w-full ${width} px-4`}>
            {title && <div className="truncate pb-1 text-xl font-bold">{title}</div>}
            {tabs && <TabNav tabs={tabs} label={`${area ?? "Main"} sections`} />}
          </div>
        )}
      </header>
      <main className={`mx-auto flex w-full ${width} flex-1 flex-col gap-5 px-4 py-6`}>{children}</main>
    </div>
  );
}

/** A page heading with an optional line under it. */
export function PageTitle({ children, sub, back }: { children: React.ReactNode; sub?: React.ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="flex flex-col gap-1">
      {back && (
        <Link href={back.href as Route} className="text-sm font-medium text-primary">
          ← {back.label}
        </Link>
      )}
      <h1 className="text-2xl font-bold">{children}</h1>
      {sub && <div className="text-fg-muted">{sub}</div>}
    </div>
  );
}
