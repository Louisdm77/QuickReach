"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/ops", label: "Overview" },
  { href: "/ops/businesses", label: "Businesses" },
  { href: "/ops/riders", label: "Riders" },
  { href: "/ops/cities", label: "Cities & prices" },
] as const;

export function OpsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Operations" className="flex gap-1 overflow-x-auto">
      {ITEMS.map((item) => {
        const active = item.href === "/ops" ? pathname === "/ops" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap rounded-[var(--radius-md)] px-3 py-2 text-sm font-medium ${active ? "bg-primary text-primary-fg" : "text-fg-muted hover:bg-surface hover:text-fg"}`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
