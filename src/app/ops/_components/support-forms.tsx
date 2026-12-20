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

/** Case-by-case financial decision for an order already handed to the rider. */
export function RefundReviewForm({
  action,
  currency,
  remaining,
  branchName,
  bearers,
  note = "A decision does not change the order status.",
}: {
  action: Action;
  currency: string;
  remaining: string;
  branchName: string;
  /** Who may bear the refund. Defaults to the branch (business) or Doorly, for shop orders. */
  bearers?: { value: string; label: string }[];
  note?: string;
}) {
  const options = bearers ?? [{ value: "business", label: `${branchName} (business)` }, { value: "platform", label: "Doorly" }];
  const [state, formAction] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && <Alert tone="success">{state.message ?? "Decision saved."}</Alert>}
      <p className="text-sm text-fg-muted">
        Maximum remaining refundable amount: <strong>{remaining}</strong>. {note}
      </p>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Decision
        <select name="decision" defaultValue="approve" className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2">
          <option value="approve">Approve refund</option>
          <option value="decline">Decline claim</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Refund amount ({currency}, major units)
        <input name="amount" inputMode="decimal" placeholder="e.g. 2500 or 2500.00" className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2" />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Who bears the approved refund?
        <select name="costBearer" defaultValue={options[0]!.value} className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2">
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Decision reason
        <textarea name="reason" rows={3} maxLength={500} required className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2" placeholder="Explain the decision and why this party bears the cost." />
      </label>
      <SubmitButton pendingLabel="Recording decision...">Record decision</SubmitButton>
    </form>
  );
}
