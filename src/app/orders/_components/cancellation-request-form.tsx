"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Field } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (previous: FormState, form: FormData) => Promise<FormState>;

/** The customer asks the branch to confirm whether cancellation is still possible. */
export function CancellationRequestForm({ action, reference }: { action: Action; reference: string }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const router = useRouter();
  useEffect(() => { if (state.ok) router.refresh(); }, [state, router]);
  return (
    <details className="rounded-[var(--radius-md)] border border-border p-3">
      <summary className="cursor-pointer text-sm font-semibold">Request cancellation</summary>
      <form action={formAction} className="mt-3 flex flex-col gap-3">
        <input type="hidden" name="reference" value={reference} />
        {state.error && <Alert tone="danger">{state.error}</Alert>}
        {state.message && <Alert tone="success">{state.message}</Alert>}
        <Field label="Why do you want to cancel?" name="reason" required placeholder="Tell the business briefly" defaultValue={state.values?.reason} error={state.fieldErrors?.reason} />
        <p className="text-xs text-fg-muted">The branch will check whether preparation has started and approve or decline your request.</p>
        <Button type="submit" fullWidth disabled={pending}>{pending ? "Sending request..." : "Send cancellation request"}</Button>
      </form>
    </details>
  );
}
