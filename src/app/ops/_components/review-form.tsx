"use client";

import { useActionState } from "react";
import { Alert, Button, Checkbox, FormProblems } from "@/ui";
import type { FormState } from "../../_lib/form-state";

/**
 * Approve / reject controls for an application. The decision is sent as the
 * value of the button pressed; a note is required to reject.
 */
export function ReviewForm({
  action,
  requireInPersonCheck = false,
  approveLabel = "Approve",
  rejectLabel = "Not approved",
  notePlaceholder = "Required if not approving: tell them what to fix.",
}: {
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  requireInPersonCheck?: boolean;
  approveLabel?: string;
  rejectLabel?: string;
  notePlaceholder?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  if (state.ok) return <Alert tone="success">{state.message}</Alert>;
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {requireInPersonCheck && (
        <Checkbox
          name="checkedInPerson"
          label="I have checked this rider's ID, rider's permit and motorcycle papers (uploaded below or in person)"
          error={state.fieldErrors?.checkedInPerson}
        />
      )}
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">Note</span>
        <textarea
          name="note"
          rows={2}
          maxLength={1000}
          className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-base"
          placeholder={notePlaceholder}
          aria-invalid={state.fieldErrors?.note ? true : undefined}
        />
        {state.fieldErrors?.note && <span className="text-danger">{state.fieldErrors.note}</span>}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          {approveLabel}
        </Button>
        <Button type="submit" name="decision" value="reject" variant="secondary" disabled={pending}>
          {rejectLabel}
        </Button>
      </div>
      <FormProblems />
    </form>
  );
}
