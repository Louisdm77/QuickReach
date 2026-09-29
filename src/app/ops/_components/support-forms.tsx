"use client";

import { useActionState, useEffect, useRef } from "react";
import { Alert, Checkbox, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Staff reply, with "mark as solved" in the same step. */
export function AgentReplyForm({ action }: { action: Action }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) form.current?.reset();
  }, [state]);
  return (
    <form ref={form} action={formAction} className="flex flex-col gap-3" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && <Alert tone="success">Reply sent.</Alert>}
      <label htmlFor="field-message" className="text-sm font-bold">
        Reply
      </label>
      <textarea
        id="field-message"
        name="message"
        rows={4}
        maxLength={2000}
        defaultValue={state.ok ? "" : state.values?.message}
        className="rounded-[var(--radius-md)] border border-border bg-bg px-4 py-3 text-base outline-none focus:border-primary"
      />
      {state.fieldErrors?.message && <p className="text-sm text-danger">{state.fieldErrors.message}</p>}
      <Checkbox name="resolve" label="Mark as solved" hint="They can still reply, which reopens it." />
      <SubmitButton pendingLabel="Sending...">Send reply</SubmitButton>
    </form>
  );
}

/** One button that changes a conversation's status. */
export function StatusButton({ action, status, label }: { action: Action; status: string; label: string }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="status" value={status} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <SubmitButton pendingLabel="Saving..." variant="secondary">
        {label}
      </SubmitButton>
    </form>
  );
}
