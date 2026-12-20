"use client";

import { useActionState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../../../_lib/form-state";

/** Cancel an accepted order before handover and refund the customer in full. A reason is required and recorded with your name. */
export function CancelAcceptedOrderForm({ action }: { action: (prev: FormState, form: FormData) => Promise<FormState> }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  if (state.ok) return <Alert tone="success">{state.message}</Alert>;
  return (
    <form action={formAction} className="flex flex-col gap-2 sm:max-w-md" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <label htmlFor="cancel-accepted-reason" className="text-xs font-bold">
        Why are you cancelling it?
      </label>
      <input
        id="cancel-accepted-reason"
        name="reason"
        required
        minLength={3}
        maxLength={300}
        defaultValue={state.values?.reason}
        placeholder="For example: shop unreachable, item no longer available"
        className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary"
      />
      {state.fieldErrors?.reason && <p className="text-sm text-danger">{state.fieldErrors.reason}</p>}
      <SubmitButton pendingLabel="Cancelling and refunding..." variant="secondary">
        Cancel and refund in full
      </SubmitButton>
    </form>
  );
}
