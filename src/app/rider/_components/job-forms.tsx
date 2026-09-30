"use client";

import { useActionState, useState } from "react";
import { Alert, Button, Field, SelectField } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** A 4-digit handover code. Wrong codes are counted on the server. */
export function CodeForm({ action, reference, label, hint, button }: { action: Action; reference: string; label: string; hint: string; button: string }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-3" key={state.ok ? "done" : "code"}>
      <input type="hidden" name="reference" value={reference} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      <Field
        label={label}
        name="code"
        hint={hint}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{4}"
        maxLength={4}
        required
        error={state.fieldErrors?.code}
      />
      <Button type="submit" fullWidth disabled={pending} aria-disabled={pending}>
        {pending ? "Checking..." : button}
      </Button>
    </form>
  );
}

/** Hand a job back before pickup. Hidden behind a link so it is not pressed by accident. */
export function ReleaseForm({ action, reference, reasons }: { action: Action; reference: string; reasons: { value: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  if (!open) {
    return (
      <button type="button" className="text-sm text-fg-muted underline" onClick={() => setOpen(true)}>
        I can&apos;t do this job
      </button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border p-4">
      <input type="hidden" name="reference" value={reference} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <SelectField label="Why are you handing it back?" name="reason" options={reasons} placeholder="Choose a reason" required error={state.fieldErrors?.reason} />
      <p className="text-sm text-fg-muted">The job goes back to other riders. Please only do this if you really can&apos;t finish it.</p>
      <div className="flex gap-2">
        <Button type="submit" variant="danger" disabled={pending}>
          {pending ? "Handing back..." : "Hand back the job"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
          Keep the job
        </Button>
      </div>
    </form>
  );
}

/** "I can't deliver it": why, how many times they called, and a note. Hidden behind a link. */
export function MissedForm({ action, reference, reasons }: { action: Action; reference: string; reasons: { value: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  if (!open) {
    return (
      <button type="button" className="w-fit text-sm font-bold text-danger underline" onClick={() => setOpen(true)}>
        I can&apos;t deliver it
      </button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border bg-bg p-4">
      <input type="hidden" name="reference" value={reference} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <SelectField label="What happened?" name="reason" options={reasons} placeholder="Choose one" required error={state.fieldErrors?.reason} />
      <SelectField
        label="How many times did you call the receiver?"
        name="calls"
        options={[
          { value: "0", label: "I didn't call" },
          { value: "1", label: "Once" },
          { value: "2", label: "Twice" },
          { value: "3", label: "3 times or more" },
        ]}
        defaultValue="2"
        error={state.fieldErrors?.calls}
      />
      <Field label="Anything to add? (optional)" name="note" maxLength={300} error={state.fieldErrors?.note} />
      <p className="text-sm text-fg-muted">
        We&apos;ll tell the sender and text the receiver that you&apos;re there. Wait about 10 minutes; if they still don&apos;t come, you take the package back and are
        paid for the job.
      </p>
      <div className="flex gap-2">
        <Button type="submit" variant="danger" disabled={pending}>
          {pending ? "Saving..." : "Report it"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
          Keep trying
        </Button>
      </div>
    </form>
  );
}
