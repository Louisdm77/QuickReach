"use client";

import { useActionState, useState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

const WORDS = ["", "Poor", "Not great", "Okay", "Good", "Excellent"];

function StarPicker({ name, label, error }: { name: string; label: string; error?: string | undefined }) {
  const [value, setValue] = useState(0);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-sm font-bold">{label}</legend>
      <div className="flex items-center gap-1" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={value === i}
            aria-label={`${i} ${i === 1 ? "star" : "stars"}`}
            onClick={() => setValue(i)}
            className="flex h-11 w-11 items-center justify-center rounded-full active:scale-90"
          >
            <svg viewBox="0 0 24 24" className={`h-8 w-8 ${i <= value ? "fill-accent" : "fill-border"}`} aria-hidden>
              <path d="m12 2.8 2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8Z" />
            </svg>
          </button>
        ))}
        <span className="ml-2 text-sm font-bold text-fg-muted">{WORDS[value]}</span>
      </div>
      <input type="hidden" name={name} value={value || ""} />
      {error && <p className="text-sm text-danger">{error}</p>}
    </fieldset>
  );
}

/** Stars for one or two things (the shop, the rider), an optional comment, and Send. */
export function RatingForm({ action, pickers, title }: { action: Action; pickers: { name: string; label: string }[]; title: string }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  if (state.ok) return <Alert tone="success">Thanks for your rating!</Alert>;
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
      <p className="font-display text-lg font-extrabold">{title}</p>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {pickers.map((p) => (
        <StarPicker key={p.name} name={p.name} label={p.label} error={state.fieldErrors?.[p.name]} />
      ))}
      <label htmlFor="rating-comment" className="text-sm font-bold">
        Anything to add? (optional)
      </label>
      <textarea
        id="rating-comment"
        name="comment"
        rows={2}
        maxLength={500}
        defaultValue={state.values?.comment}
        className="rounded-[var(--radius-md)] border border-border bg-bg px-4 py-3 text-base outline-none focus:border-primary"
      />
      <SubmitButton pendingLabel="Sending...">Send rating</SubmitButton>
    </form>
  );
}
