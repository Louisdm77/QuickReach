"use client";

import { useActionState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Retry a refund Paystack definitely refused. A reason is required and recorded with your name. */
export function RetryRefundForm({ action, refundId }: { action: Action; refundId: string }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const id = `retry-reason-${refundId}`;
  return (
    <form action={formAction} className="flex flex-col gap-2" noValidate>
      <input type="hidden" name="refundId" value={refundId} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      <label htmlFor={id} className="text-xs font-bold">
        Why are you retrying it?
      </label>
      <input
        id={id}
        name="reason"
        required
        minLength={3}
        maxLength={300}
        defaultValue={state.ok ? "" : state.values?.reason}
        placeholder="For example: customer's bank was offline, Paystack says try again"
        className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary"
      />
      {state.fieldErrors?.reason && <p className="text-sm text-danger">{state.fieldErrors.reason}</p>}
      <SubmitButton pendingLabel="Checking with Paystack..." variant="secondary">
        Retry refund
      </SubmitButton>
    </form>
  );
}

/** Ask Paystack what happened to a refund now (records the answer; never sends a new refund). */
export function CheckRefundForm({ action, refundId }: { action: Action; refundId: string }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="refundId" value={refundId} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && state.message && <Alert tone="info">{state.message}</Alert>}
      <SubmitButton pendingLabel="Asking Paystack..." variant="secondary">
        Check with Paystack
      </SubmitButton>
    </form>
  );
}
