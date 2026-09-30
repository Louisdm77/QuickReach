"use client";

import { useActionState, useState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Tap 1 to 5 stars. The choice goes in a hidden field called `name`. */
function StarPicker({ name, label }: { name: string; label: string }) {
  const [value, setValue] = useState(0);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-sm font-bold">{label}</legend>
      <input type="hidden" name={name} value={value || ""} />
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setValue(n)}
            aria-label={`${n} ${n === 1 ? "star" : "stars"}`}
            aria-pressed={value === n}
            className={`flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] text-3xl leading-none ${n <= value ? "text-accent" : "text-border"}`}
          >
            ★
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Star ratings for one or two things (for example the shop and the rider), with an optional comment. */
export function RatingForm({ action, pickers, title }: { action: Action; pickers: { name: string; label: string }[]; title: string }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  if (state.ok) return <Alert tone="success">Thanks for your rating!</Alert>;
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
      <p className="font-bold">{title}</p>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {pickers.map((p) => (
        <StarPicker key={p.name} name={p.name} label={p.label} />
      ))}
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-bold">Anything to add? (optional)</span>
        <textarea name="comment" rows={2} maxLength={500} className="rounded-[var(--radius-md)] border border-border bg-bg px-4 py-2 text-base outline-none focus:border-primary" />
      </label>
      <SubmitButton pendingLabel="Sending...">Send rating</SubmitButton>
    </form>
  );
}
