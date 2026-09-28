type Tone = "info" | "success" | "warning" | "danger";

const TONES: Record<Tone, string> = {
  info: "border-info/25 bg-info/10",
  success: "border-success/25 bg-primary-soft",
  warning: "border-accent/60 bg-accent-soft",
  danger: "border-danger/30 bg-danger/10",
};

/** Status message. `role="alert"` for errors so screen readers announce them immediately. */
export function Alert({ tone = "info", title, children }: { tone?: Tone; title?: string; children?: React.ReactNode }) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={`rounded-[var(--radius-md)] border px-4 py-3 text-sm leading-relaxed ${TONES[tone]}`}>
      {title && <p className="font-bold">{title}</p>}
      {children && <div className={title ? "mt-1" : ""}>{children}</div>}
    </div>
  );
}
