/** Public tracking must never substitute a full street address for a missing area. */
export function publicDropoffArea(area: string | null | undefined): string {
  return area?.trim() || "your saved address";
}
