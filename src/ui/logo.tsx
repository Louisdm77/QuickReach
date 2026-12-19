import type { Route } from "next";
import Link from "next/link";

/**
 * The Doorly mark: a dispatch bike carrying a delivery box (with a small door
 * on it), on a green tile. Colours come from the theme tokens where they can;
 * the wheels and the door are fixed ink and green so the bike reads on the tile.
 * The same drawing, with fixed colours, is src/app/icon.svg (browser tab icon).
 */
export function LogoMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" className={className} aria-hidden>
      <rect width="120" height="120" rx="28" className="fill-primary" />
      <g transform="translate(14 10) scale(0.8)">
        <rect x="12" y="28" width="38" height="32" rx="7" className="fill-accent" />
        <path d="M25 60 V49 a6 6 0 0 1 12 0 V60 Z" fill="#08875b" />
        <path d="M16 71 Q16 62 27 62 H56 Q63 62 65 69 L68 78 H23 Q16 78 16 71 Z" fill="#ffffff" />
        <path d="M63 78 L87 67 M93 90 L81 38 M72 38 H90" stroke="#ffffff" strokeWidth="9" strokeLinecap="round" fill="none" />
        <circle cx="30" cy="91" r="13" fill="#08875b" stroke="#0f1a14" strokeWidth="10" />
        <circle cx="93" cy="91" r="13" fill="#08875b" stroke="#0f1a14" strokeWidth="10" />
      </g>
    </svg>
  );
}

/** The "oo" of the wordmark drawn as two bike wheels joined by a frame. Sized in em, so it follows the text size. */
function Wheels({ onBrand }: { onBrand: boolean }) {
  return (
    <svg viewBox="0 0 74 40" aria-hidden className="mx-[0.03em] mt-[0.12em] h-[0.62em] w-[1.15em] shrink-0">
      <g fill="none" strokeWidth="7" className={onBrand ? "stroke-white" : "stroke-primary"}>
        <circle cx="17" cy="22" r="13" />
        <circle cx="57" cy="22" r="13" />
      </g>
      <path
        d="M17 22 H33 L44 6 L57 22"
        fill="none"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={onBrand ? "stroke-accent" : "stroke-fg"}
      />
    </svg>
  );
}

const SIZES = {
  md: { mark: "h-9 w-9", text: "text-xl" },
  lg: { mark: "h-12 w-12", text: "text-3xl" },
} as const;

/** Mark plus the "Doorly" wordmark, whose "oo" are bike wheels (white and lime on the coloured top bar). */
export function Logo({ href = "/", size = "md", onBrand = false }: { href?: string; size?: keyof typeof SIZES; onBrand?: boolean }) {
  const s = SIZES[size];
  return (
    <Link href={href as Route} className="flex items-center gap-2.5" aria-label="Doorly home">
      <LogoMark className={s.mark} />
      <span className={`flex items-center ${s.text} font-display font-extrabold tracking-tight ${onBrand ? "text-white" : "text-fg"}`}>
        d<Wheels onBrand={onBrand} />rly
      </span>
    </Link>
  );
}
