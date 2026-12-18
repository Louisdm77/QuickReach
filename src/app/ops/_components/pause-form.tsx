"use client";

import { useActionState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Pause or resume a rider or business, with a required reason (recorded with your name). */
export function PauseForm({
  action,
  paused,
  what,
  effect,
  labels,
}: {
  action: Action;
  paused: boolean;
  what: string;
  effect: string;
  labels?: { pause: string; resume: string };
}) {
  const [state, formAction] = useActionState(action, {} as FormState);
  if (state.ok) return <Alert tone="success">{state.message}</Alert>;
  const label = paused ? (labels?.resume ?? `Resume ${what}`) : (labels?.pause ?? `Pause ${what}`);
  return (
    <details className="text-sm">
      <summary className={`cursor-pointer font-semibold ${paused ? "text-primary" : "text-danger"}`}>{label}</summary>
      <form action={formAction} className="mt-2 flex flex-col gap-2" noValidate>
        <p className="text-fg-muted">{effect}</p>
        {state.error && <Alert tone="danger">{state.error}</Alert>}
        <input
          name="reason"
          required
          minLength={5}
          maxLength={300}
          defaultValue={state.values?.reason}
          placeholder={paused ? "Why? For example: documents renewed" : "Why? For example: complaints under review"}
          className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary"
        />
        {state.fieldErrors?.reason && <p className="text-danger">{state.fieldErrors.reason}</p>}
        <SubmitButton pendingLabel="Saving..." variant={paused ? "secondary" : "danger"}>
          {label}
        </SubmitButton>
      </form>
    </details>
  );
}

/** A search box that keeps the current tab. */
export function ListSearch({ base, view, q, placeholder }: { base: string; view: string; q: string; placeholder: string }) {
  return (
    <form action={base} method="get" role="search" className="flex flex-wrap gap-2">
      <input type="hidden" name="view" value={view} />
      <input
        name="q"
        defaultValue={q}
        placeholder={placeholder}
        aria-label={placeholder}
        className="min-w-56 flex-1 rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary"
      />
      <button type="submit" className="rounded-[var(--radius-md)] border border-border px-3 py-2 text-sm font-semibold">
        Search
      </button>
    </form>
  );
}
