/**
 * Doorly's own simple line drawings (no photos needed). They take the
 * current text colour, so they work on yellow, green and in dark mode.
 */
type Props = { className?: string };

/** The dispatch bike from the Doorly logo, with its delivery box. Body in the current text colour. */
export function RiderWithParcel({ className = "h-16 w-24" }: Props) {
  return (
    <svg viewBox="6 22 104 86" className={className} aria-hidden>
      <rect x="12" y="28" width="38" height="32" rx="7" className="fill-primary" />
      <path d="M25 60 V49 a6 6 0 0 1 12 0 V60 Z" className="fill-accent" />
      <path d="M16 71 Q16 62 27 62 H56 Q63 62 65 69 L68 78 H23 Q16 78 16 71 Z" fill="currentColor" />
      <path d="M63 78 L87 67 M93 90 L81 38 M72 38 H90" stroke="currentColor" strokeWidth="8" strokeLinecap="round" fill="none" />
      <circle cx="30" cy="91" r="12" className="fill-bg" stroke="currentColor" strokeWidth="8" />
      <circle cx="93" cy="91" r="12" className="fill-bg" stroke="currentColor" strokeWidth="8" />
    </svg>
  );
}

/** A shopping bag. */
export function ShoppingBag({ className = "h-16 w-24" }: Props) {
  return (
    <svg viewBox="0 0 92 64" className={`fill-none stroke-current ${className}`} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M14 22h64l-5 34H19Z" />
      <path d="M32 22a14 14 0 0 1 28 0" />
      <path d="M36 36v10M46 36v10M56 36v10" />
      <path d="M4 10h12M78 10h10" />
    </svg>
  );
}

/** An open, empty box: for "nothing here yet". */
export function EmptyBox({ className = "h-20 w-28" }: Props) {
  return (
    <svg viewBox="0 0 112 80" className={`fill-none stroke-current ${className}`} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M22 34 56 22l34 12v30L56 76 22 64Z" />
      <path d="M22 34l34 12 34-12M56 46v30" />
      <path d="M22 34 12 22l34-12 10 12M90 34l10-12-34-12-10 12" />
    </svg>
  );
}
