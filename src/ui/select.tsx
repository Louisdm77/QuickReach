import type { SelectHTMLAttributes } from "react";

export function SelectField({
  label,
  name,
  error,
  hint,
  options,
  placeholder,
  ...select
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  name: string;
  error?: string | undefined;
  hint?: string;
  placeholder?: string;
  options: readonly { value: string; label: string }[];
}) {
  const id = `field-${name}`;
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-bold">
        {label}
      </label>
      <select
        id={id}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`min-h-12 rounded-[var(--radius-md)] border bg-bg px-4 py-2 text-base outline-none transition focus:border-primary ${error ? "border-danger" : "border-border"}`}
        {...select}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-fg-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function Checkbox({ label, name, hint, defaultChecked, error }: { label: string; name: string; hint?: string; defaultChecked?: boolean; error?: string | undefined }) {
  const id = `field-${name}`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex items-start gap-3 text-sm">
        <input id={id} name={name} type="checkbox" defaultChecked={defaultChecked} className="mt-1 h-5 w-5 shrink-0" aria-invalid={error ? true : undefined} />
        <span>
          <span className="font-medium">{label}</span>
          {hint && <span className="block text-fg-muted">{hint}</span>}
        </span>
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const tone: Record<string, string> = {
    pending_verification: "bg-warning/15 text-warning",
    active: "bg-success/15 text-success",
    rejected: "bg-danger/15 text-danger",
    suspended: "bg-danger/15 text-danger",
  };
  const label: Record<string, string> = {
    pending_verification: "Awaiting review",
    active: "Approved",
    rejected: "Not approved",
    suspended: "Suspended",
  };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone[status] ?? "bg-surface text-fg-muted"}`}>
      {label[status] ?? status.replaceAll("_", " ")}
    </span>
  );
}

/** A business's standing, in the words businesses and admins use. */
export function BusinessBadge({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    pending_verification: ["Not verified yet", "bg-warning/15 text-warning"],
    active: ["✓ Verified", "bg-success/15 text-success"],
    rejected: ["Blocked", "bg-danger/15 text-danger"],
    suspended: ["Suspended", "bg-danger/15 text-danger"],
    closed: ["Closed", "bg-surface text-fg-muted"],
  };
  const [label, tone] = map[status] ?? [status.replaceAll("_", " "), "bg-surface text-fg-muted"];
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>;
}
