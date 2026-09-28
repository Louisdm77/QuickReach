import type { Route } from "next";
import Link from "next/link";

/**
 * The QuickReach mark: a taped parcel moving fast (motion lines), on a green
 * tile. Colours come from the theme tokens, so it follows dark mode.
 * The same drawing, with fixed colours, is src/app/icon.svg (browser tab icon).
 */
export function LogoMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <rect width="48" height="48" rx="12" className="fill-primary" />
      <g strokeWidth="3.2" strokeLinecap="round" className="stroke-accent">
        <line x1="6.5" y1="18" x2="13" y2="18" />
        <line x1="4.5" y1="24.5" x2="13" y2="24.5" />
        <line x1="8.5" y1="31" x2="13" y2="31" />
      </g>
      <rect x="17" y="12" width="25" height="24" rx="3.5" fill="#ffffff" />
      <path d="M17 19.5 H42" strokeWidth="2" className="stroke-primary" />
      <rect x="26.5" y="12" width="6" height="11" className="fill-accent" />
    </svg>
  );
}

const SIZES = {
  md: { mark: "h-9 w-9", text: "text-xl" },
  lg: { mark: "h-12 w-12", text: "text-3xl" },
} as const;

/** Mark plus the two-tone "QuickReach" wordmark. */
export function Logo({ href = "/", size = "md" }: { href?: string; size?: keyof typeof SIZES }) {
  const s = SIZES[size];
  return (
    <Link href={href as Route} className="flex items-center gap-2.5" aria-label="QuickReach home">
      <LogoMark className={s.mark} />
      <span className={`${s.text} font-display font-extrabold tracking-tight text-fg`}>
        Quick<span className="text-primary">Reach</span>
      </span>
    </Link>
  );
}
