/** Plain-language delivery status for businesses and customers. */
const LABELS: Record<string, { label: string; tone: string }> = {
  pending: { label: "Being prepared", tone: "bg-surface text-fg-muted" },
  searching_for_driver: { label: "Finding a rider", tone: "bg-warning/15 text-warning" },
  assigned: { label: "Rider on the way to pickup", tone: "bg-info/15 text-info" },
  at_pickup: { label: "Rider at pickup", tone: "bg-info/15 text-info" },
  picked_up: { label: "Picked up", tone: "bg-info/15 text-info" },
  in_transit: { label: "On the way to customer", tone: "bg-info/15 text-info" },
  delivered: { label: "Delivered", tone: "bg-success/15 text-success" },
  failed: { label: "Delivery attempt failed", tone: "bg-danger/15 text-danger" },
  returning: { label: "Returning to you", tone: "bg-warning/15 text-warning" },
  returned: { label: "Returned", tone: "bg-surface text-fg-muted" },
  cancelled: { label: "Cancelled", tone: "bg-surface text-fg-muted" },
  disputed: { label: "Under review", tone: "bg-warning/15 text-warning" },
  dispute_resolved: { label: "Resolved", tone: "bg-surface text-fg-muted" },
};

export function deliveryStatusLabel(status: string): string {
  return LABELS[status]?.label ?? status.replaceAll("_", " ");
}

export function DeliveryStatusBadge({ status }: { status: string }) {
  const s = LABELS[status] ?? { label: status, tone: "bg-surface text-fg-muted" };
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.tone}`}>{s.label}</span>;
}
