"use client";

import { useActionState } from "react";
import { Alert, Field, SubmitButton } from "@/ui";
import type { FormState } from "../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Two fields and Save; shows "Saved." or what to fix. */
export function DetailsForm({
  action,
  fields,
  submitLabel = "Save",
}: {
  action: Action;
  fields: { name: string; label: string; value: string; type?: string; hint?: string; autoComplete?: string }[];
  submitLabel?: string;
}) {
  const [state, formAction] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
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
      <SubmitButton pendingLabel="Saving...">{submitLabel}</SubmitButton>
    </form>
  );
}
