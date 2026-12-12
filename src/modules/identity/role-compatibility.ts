/**
 * Customer shopping identity is a profile, not an exclusive operating role.
 * A person may shop and also hold a business membership with the same login.
 * Staff and rider roles remain mutually exclusive with both.
 */
export type AccountRole = "staff" | "business" | "rider" | "customer";

export function canCombineAccountRoles(current: AccountRole | null, wanted: AccountRole): boolean {
  if (current === null || current === wanted) return true;
  return (current === "customer" && wanted === "business")
    || (current === "business" && wanted === "customer");
}
