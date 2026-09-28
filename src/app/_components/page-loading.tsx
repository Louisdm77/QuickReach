/** Shown straight away while a page loads, so a tap always does something visible. */
export function PageLoading({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="flex flex-col gap-4" role="status" aria-live="polite">
      <div className="flex items-center gap-3 text-fg-muted">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-r-transparent" aria-hidden />
        <span className="font-medium">{label}</span>
      </div>
      <div className="h-7 w-2/3 animate-pulse rounded-[var(--radius-md)] bg-border/60" aria-hidden />
      <div className="h-28 animate-pulse rounded-[var(--radius-lg)] bg-border/40" aria-hidden />
      <div className="h-28 animate-pulse rounded-[var(--radius-lg)] bg-border/40" aria-hidden />
    </div>
  );
}
