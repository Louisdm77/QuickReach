/**
 * QuickReach's own simple line drawings (no photos needed). They take the
 * current text colour, so they work on yellow, green and in dark mode.
 */
type Props = { className?: string };

/** A rider on a motorcycle carrying a parcel. */
export function RiderWithParcel({ className = "h-16 w-24" }: Props) {
  return (
    <svg viewBox="0 0 92 64" className={`fill-none stroke-current ${className}`} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="18" cy="50" r="10" />
      <circle cx="72" cy="50" r="10" />
      <path d="M18 50h14l10-18h18l12 18" />
      <path d="M42 32l-6-12h-9" />
      <rect x="48" y="10" width="22" height="18" rx="3" className="fill-bg" />
      <path d="M48 18h22M59 10v18" />
      <path d="M2 30h10M4 38h8" />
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
