import type { Route } from "next";
import Link from "next/link";

/** The lightning bolt, drawn in the 48 x 48 tile (same path as icon.svg). */
const BOLT = "M12.6 11.5 L4.6 25.6 H9.6 L7.4 36.5 L15.4 21.9 H10.4 L13.2 11.5 Z";

/**
 * The Dehlivar mark: a lightning bolt beside a taped parcel (fast delivery),
 * on a green tile. Colours come from the theme tokens, so it follows dark mode.
 * The same drawing, with fixed colours, is src/app/icon.svg (browser tab icon).
 */
export function LogoMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <rect width="48" height="48" rx="12" className="fill-primary" />
      <path d={BOLT} strokeWidth="0.8" strokeLinejoin="round" className="fill-accent stroke-accent" />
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

/** Mark plus the two-tone "Dehlivar" wordmark (the extra r in green, or lime on the coloured top bar). */
export function Logo({ href = "/", size = "md", onBrand = false }: { href?: string; size?: keyof typeof SIZES; onBrand?: boolean }) {
  const s = SIZES[size];
  return (
    <Link href={href as Route} className="flex items-center gap-2.5" aria-label="Dehlivar home">
      <LogoMark className={s.mark} />
      <span className={`${s.text} font-display font-extrabold tracking-tight ${onBrand ? "text-white" : "text-fg"}`}>
        Dehliva<span className={onBrand ? "text-accent" : "text-primary"}>r</span>
      </span>
    </Link>
  );
}
