import { PERSONAL_ORG_SLUG } from "./personal";

/**
 * The page a notification about a delivery should open for this person: the
 * rider's job screen, the customer's order, the business's own delivery page,
 * or the personal send page. Each account type only has its own pages, so a
 * link meant for someone else shows "wrong account".
 */
export function deliveryPageFor(
  recipientUserId: string,
  delivery: { reference: string; driver_user_id: string | null; order_reference: string | null; org_slug: string | null },
): string {
  if (delivery.driver_user_id && recipientUserId === delivery.driver_user_id) return "/rider";
  if (delivery.order_reference) return `/orders/${delivery.order_reference}`;
  if (delivery.org_slug && delivery.org_slug !== PERSONAL_ORG_SLUG) return `/business/${delivery.org_slug}/deliveries/${delivery.reference}`;
  return `/send/${delivery.reference}`;
}
