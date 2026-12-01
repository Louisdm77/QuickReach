"use client";

import { useActionState, useState } from "react";
import { Alert, Field, SubmitButton } from "@/ui";
import type { FormState } from "../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Two fields and Save; shows "Saved." or what to fix. */
export function DetailsForm({
  action,
  fields,
  submitLabel = "Save",
  collapsible = false,
}: {
  action: Action;
  collapsible?: boolean;
  fields: { name: string; label: string; value: string; type?: string; hint?: string; autoComplete?: string }[];
  submitLabel?: string;
}) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const [editing, setEditing] = useState(!collapsible);
  return (
    <div className="flex flex-col gap-3">
      {collapsible && !editing && (
        <button type="button" onClick={() => setEditing(true)} className="inline-flex min-h-9 items-center justify-center rounded-full border border-border px-3 text-sm font-semibold text-fg hover:bg-surface">
          Edit details
        </button>
      )}
      {editing && <form action={formAction} className="flex flex-col gap-3" noValidate>
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {fields.map((f) => (
        <Field
          key={f.name}
          label={f.label}
          name={f.name}
          type={f.type ?? "text"}
          {...(f.hint ? { hint: f.hint } : {})}
          {...(f.autoComplete ? { autoComplete: f.autoComplete } : {})}
          defaultValue={state.values?.[f.name] ?? f.value}
          error={state.fieldErrors?.[f.name]}
        />
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton pendingLabel="Saving...">{submitLabel}</SubmitButton>
        {collapsible && <button type="button" onClick={() => setEditing(false)} className="inline-flex min-h-10 items-center justify-center rounded-full px-3 text-sm font-semibold text-fg-muted hover:bg-surface">Cancel</button>}
      </div>
    </form>}
    </div>
  );
}
