"use client";

import { useActionState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { cancelOverdueOrderAction } from "./actions";

/** Cancel an overdue paid order and refund the customer in full. A reason is required and recorded with your name. */
export function CancelOverdueOrderForm({ reference }: { reference: string }) {
  const [state, formAction] = useActionState(cancelOverdueOrderAction, {} as FormState);
  const id = `cancel-reason-${reference}`;
  if (state.ok) return <Alert tone="success">{state.message}</Alert>;
  return (
    <form action={formAction} className="mt-2 flex flex-col gap-2 sm:max-w-md" noValidate>
      <input type="hidden" name="reference" value={reference} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <label htmlFor={id} className="text-xs font-bold">
        Why are you cancelling it?
      </label>
      <input
        id={id}
        name="reason"
        required
        minLength={3}
        maxLength={300}
        defaultValue={state.values?.reason}
        placeholder="For example: shop unreachable, automatic cancel didn't run"
        className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary"
      />
      {state.fieldErrors?.reason && <p className="text-sm text-danger">{state.fieldErrors.reason}</p>}
      <SubmitButton pendingLabel="Cancelling and refunding..." variant="secondary">
        Cancel and refund in full
      </SubmitButton>
    </form>
  );
}
