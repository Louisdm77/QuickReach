/** Five stars, filled up to the rating (read-only). */
export function Stars({ rating, size = "sm" }: { rating: number; size?: "sm" | "lg" }) {
  const full = Math.round(rating);
  return (
    <span className={`inline-flex items-center ${size === "lg" ? "gap-0.5" : ""}`} aria-label={`${rating} out of 5 stars`} role="img">
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} viewBox="0 0 24 24" className={`${size === "lg" ? "h-6 w-6" : "h-4 w-4"} ${i <= full ? "fill-accent" : "fill-border"}`} aria-hidden>
          <path d="m12 2.8 2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8Z" />
        </svg>
      ))}
    </span>
  );
}

/** "★ 4.6 (23)" for cards; "New" when nobody has rated yet. */
export function RatingBadge({ average, count }: { average: number | null; count: number }) {
  if (!average || count === 0) return <span className="text-xs font-bold text-fg-muted">New</span>;
  return (
    <span className="inline-flex items-center gap-1 text-sm font-bold" aria-label={`Rated ${average} out of 5 by ${count} ${count === 1 ? "person" : "people"}`}>
      <svg viewBox="0 0 24 24" className="h-4 w-4 fill-accent" aria-hidden>
        <path d="m12 2.8 2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8Z" />
      </svg>
      {average.toFixed(1)} <span className="font-normal text-fg-muted">({count})</span>
    </span>
  );
}
