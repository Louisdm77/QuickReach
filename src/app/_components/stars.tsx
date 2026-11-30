/** Read-only star display for a rating out of five. */
export function Stars({ rating, size = "text-base" }: { rating: number; size?: string }) {
  const full = Math.max(0, Math.min(5, Math.round(rating)));
  return (
    <span className={`${size} tracking-tight leading-none`} role="img" aria-label={`${rating} out of 5 stars`}>
      <span className="text-accent" aria-hidden>{"★".repeat(full)}</span>
      <span className="text-border" aria-hidden>{"★".repeat(5 - full)}</span>
    </span>
  );
}

export function RatingBadge({ average, count }: { average: number | null; count: number }) {
  if (average === null || count === 0) return <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-fg-muted">New</span>;
  return <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-accent-fg">★ {average.toFixed(1)} <span className="font-medium">({count})</span></span>;
}
