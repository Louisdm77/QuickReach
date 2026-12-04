"use client";

import { useActionState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

export function AccountStatusForm({ action, status }: { action: Action; status: "active" | "suspended" }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const suspending = status === "active";
  return (
    <form action={formAction} className="flex min-w-48 flex-col gap-2">
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && <Alert tone="success">{state.message}</Alert>}
      <label className="flex flex-col gap-1 text-xs">
        <span className="font-medium">Reason (required)</span>
        <textarea name="reason" rows={2} minLength={10} maxLength={500} required
          className="min-w-48 rounded-[var(--radius-md)] border border-border bg-bg px-2 py-1.5 text-sm"
          placeholder={suspending ? "Why is this account being suspended?" : "Why is access being restored?"} />
      </label>
      <SubmitButton pendingLabel="Saving..." variant={suspending ? "danger" : "secondary"} disabled={pending}>
        {suspending ? "Suspend account" : "Reinstate account"}
      </SubmitButton>
    </form>
  );
}
