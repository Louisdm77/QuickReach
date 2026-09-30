/** Five stars, filled up to the rating (whole stars). */
export function Stars({ rating, size = "text-base" }: { rating: number; size?: string }) {
  const full = Math.round(rating);
  return (
    <span className={`${size} leading-none tracking-tight`} role="img" aria-label={`${rating} out of 5 stars`}>
      <span className="text-accent" aria-hidden>
        {"★".repeat(full)}
      </span>
      <span className="text-border" aria-hidden>
        {"★".repeat(5 - full)}
      </span>
    </span>
  );
}

/** "★ 4.5 (12)", or "New" before anyone has rated. */
export function RatingBadge({ average, count }: { average: number | null; count: number }) {
  if (average === null || count === 0) return <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-bold text-fg-muted">New</span>;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs font-extrabold text-accent-fg" aria-label={`Rated ${average} out of 5 by ${count} ${count === 1 ? "person" : "people"}`}>
      <span aria-hidden>★</span>
      {average.toFixed(1)}
      <span className="font-semibold">({count})</span>
    </span>
  );
}
