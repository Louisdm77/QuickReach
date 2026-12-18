"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Field, SelectField } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Accept a new order and say how long it will take to get ready. */
export function AcceptOrderForm({ action, reference, prepTimes }: { action: Action; reference: string; prepTimes: readonly number[] }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const router = useRouter();
  useEffect(() => { if (state.ok) router.refresh(); }, [state, router]);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="reference" value={reference} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <SelectField
        label="Ready in about"
        name="prepMinutes"
        defaultValue="20"
        options={prepTimes.map((m) => ({ value: String(m), label: m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours` }))}
      />
      <Button type="submit" fullWidth disabled={pending}>
        {pending ? "Accepting..." : "Accept order"}
      </Button>
    </form>
  );
}

/** Turn an order down. The customer gets all their money back. */
export function RejectOrderForm({ action, reference }: { action: Action; reference: string }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const router = useRouter();
  useEffect(() => { if (state.ok) router.refresh(); }, [state, router]);
  return (
    <details className="rounded-[var(--radius-md)] border border-border p-3">
      <summary className="cursor-pointer text-sm font-semibold text-danger">Can&apos;t do this order</summary>
      <form action={formAction} className="mt-3 flex flex-col gap-3">
        <input type="hidden" name="reference" value={reference} />
        {state.error && <Alert tone="danger">{state.error}</Alert>}
        <Field
          label="Reason for cancellation (the customer sees this)"
          name="reason"
          required
          placeholder="For example: out of stock"
          defaultValue={state.values?.reason}
          error={state.fieldErrors?.reason}
        />
        <p className="text-xs text-fg-muted">The customer is refunded in full, automatically.</p>
        <Button type="submit" variant="danger" fullWidth disabled={pending}>
          {pending ? "Cancelling..." : "Cancel order and refund"}
        </Button>
      </form>
    </details>
  );
}

/** Branch decision on a customer's cancellation request. */
export function CancellationDecisionForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const router = useRouter();
  useEffect(() => { if (state.ok) router.refresh(); }, [state, router]);
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border p-3">
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.message && <Alert tone="success">{state.message}</Alert>}
      <Field label="Decision note (shown to the customer)" name="reason" required placeholder="For example: preparation has already started" defaultValue={state.values?.reason} error={state.fieldErrors?.reason} />
      <div className="grid grid-cols-2 gap-2">
        <Button type="submit" name="decision" value="approve" variant="danger" disabled={pending}>
          {pending ? "Saving..." : "Approve & refund"}
        </Button>
        <Button type="submit" name="decision" value="decline" variant="secondary" disabled={pending}>
          {pending ? "Saving..." : "Decline request"}
        </Button>
      </div>
    </form>
  );
}
