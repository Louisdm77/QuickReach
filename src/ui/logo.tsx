import type { Route } from "next";
import Link from "next/link";

/** The QuickReach mark: a rounded square with a "Q" and a motion stroke. */
export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href as Route} className="flex items-center gap-2 font-bold text-fg" aria-label="QuickReach home">
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden>
        <rect width="32" height="32" rx="9" className="fill-primary" />
        <circle cx="15" cy="15" r="7" fill="none" strokeWidth="3.2" className="stroke-primary-fg" />
        <path d="M18.5 18.5 L24 24" strokeWidth="3.2" strokeLinecap="round" className="stroke-accent" />
      </svg>
      <span className="text-lg tracking-tight">QuickReach</span>
    </Link>
  );
}
