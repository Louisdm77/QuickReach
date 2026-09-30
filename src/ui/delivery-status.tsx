/** Plain-language delivery status for businesses and customers. */
const LABELS: Record<string, { label: string; tone: string }> = {
  pending: { label: "Waiting for payment", tone: "bg-warning/15 text-warning" },
  searching_for_driver: { label: "Finding a rider", tone: "bg-warning/15 text-warning" },
  assigned: { label: "Rider on the way to pickup", tone: "bg-info/15 text-info" },
  at_pickup: { label: "Rider at pickup", tone: "bg-info/15 text-info" },
  picked_up: { label: "Picked up", tone: "bg-info/15 text-info" },
  in_transit: { label: "On the way to customer", tone: "bg-info/15 text-info" },
  delivered: { label: "Delivered", tone: "bg-success/15 text-success" },
  failed: { label: "Rider can't reach the receiver", tone: "bg-warning/15 text-warning" },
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

const STEPS = ["Booked", "Rider coming", "Picked up", "Delivered"] as const;
const STEP_OF: Record<string, number> = {
  pending: 0,
  searching_for_driver: 0,
  assigned: 1,
  at_pickup: 1,
  picked_up: 2,
  in_transit: 2,
  delivered: 3,
};

/** Four-step progress bar for the normal journey. Other outcomes (cancelled, failed) show nothing. */
export function DeliveryProgress({ status }: { status: string }) {
  const current = STEP_OF[status];
  if (current === undefined) return null;
  return (
    <ol className="grid grid-cols-4 gap-1" aria-label={`Progress: ${deliveryStatusLabel(status)}`}>
      {STEPS.map((step, i) => {
        const done = i <= current;
        return (
          <li key={step} className="flex flex-col gap-1.5" aria-current={i === current ? "step" : undefined}>
            <span className={`h-2 rounded-full ${done ? "bg-primary" : "bg-border"}`} />
            <span className={`text-xs ${i === current ? "font-bold text-fg" : done ? "text-fg-muted" : "text-fg-muted/70"}`}>{step}</span>
          </li>
        );
      })}
    </ol>
  );
}
