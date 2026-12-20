/** Line icons for the Business home (same drawings as the tab bar), drawn in the current text colour. */
const PATHS = {
  orders: "M6 3h12v18l-3-2-3 2-3-2-3 2ZM9 8h6M9 12h6",
  send: "M4 7h11v10H4ZM15 10h3l2 3v4h-5M7 20a2 2 0 1 0 0-.1M17 20a2 2 0 1 0 0-.1",
  products: "M4 8 12 4l8 4v8l-8 4-8-4ZM4 8l8 4 8-4M12 12v8",
  wallet: "M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 7l12-4v4M16 13h2",
  branches: "M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5",
  team: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a6 6 0 0 1 3.5 6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2",
  chef: "M7 13h10v7H7ZM7 13a4 4 0 0 1-1-7.8A4 4 0 0 1 12 3a4 4 0 0 1 6 2.2A4 4 0 0 1 17 13",
  bike: "M5 18a3 3 0 1 0 0-.1M19 18a3 3 0 1 0 0-.1M3 14h8l2 3h3M17.5 6 20 15M16 6h3M3 7h6v5H3z",
  star: "m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z",
  alert: "M12 3 2 20h20ZM12 9v5M12 17h.01",
} as const;

export type DashboardIconName = keyof typeof PATHS;

/** Each kind of thing keeps one colour everywhere (money is always orange, deliveries always green, and so on). */
const TONE: Record<DashboardIconName, string> = {
  orders: "bg-tone-blue-soft text-tone-blue",
  send: "bg-tone-green-soft text-tone-green",
  products: "bg-tone-pink-soft text-tone-pink",
  wallet: "bg-tone-orange-soft text-tone-orange",
  branches: "bg-tone-purple-soft text-tone-purple",
  team: "bg-tone-teal-soft text-tone-teal",
  clock: "bg-tone-orange-soft text-tone-orange",
  chef: "bg-tone-pink-soft text-tone-pink",
  bike: "bg-tone-green-soft text-tone-green",
  star: "bg-tone-orange-soft text-tone-orange",
  alert: "bg-danger/10 text-danger",
};

/** Background and icon colour classes for an icon tile. */
export function iconTone(name: DashboardIconName): string {
  return TONE[name];
}

export function DashboardIcon({ name, className = "h-5 w-5" }: { name: DashboardIconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}
