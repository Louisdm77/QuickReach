"use client";

import { useActionState, useEffect, useRef } from "react";
import { Alert, Field, SelectField, SubmitButton } from "@/ui";
import type { FormState } from "../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

function MessageBox({ error, defaultValue, placeholder, rows = 5 }: { error?: string | undefined; defaultValue?: string | undefined; placeholder: string; rows?: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="field-message" className="text-sm font-bold">
        Your message
      </label>
      <textarea
        id="field-message"
        name="message"
        rows={rows}
        maxLength={2000}
        required
        placeholder={placeholder}
        defaultValue={defaultValue}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "field-message-error" : undefined}
        className={`rounded-[var(--radius-md)] border bg-bg px-4 py-3 text-base outline-none transition focus:border-primary ${error ? "border-danger" : "border-border"}`}
      />
      {error && (
        <p id="field-message-error" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** "Send us a message": what it's about, an optional order or delivery number, and the message. */
export function NewTicketForm({ action, topics, start }: { action: Action; topics: { value: string; label: string }[]; start?: { topic?: string; reference?: string } }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <SelectField label="What is it about?" name="topic" options={topics} placeholder="Choose one" defaultValue={state.values?.topic ?? start?.topic ?? ""} error={state.fieldErrors?.topic} />
      <Field
        label="Order or delivery number (if any)"
        name="reference"
        placeholder="For example QR-7K2M9PX"
        autoCapitalize="characters"
        defaultValue={state.values?.reference ?? start?.reference ?? ""}
        hint="It helps us find it quickly."
      />
      <MessageBox error={state.fieldErrors?.message} defaultValue={state.values?.message} placeholder="Tell us what happened and how we can help." />
      <SubmitButton pendingLabel="Sending...">Send message</SubmitButton>
    </form>
  );
}

/** Reply box under a conversation; clears itself after sending. */
export function ReplyForm({ action, label = "Send" }: { action: Action; label?: string }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) form.current?.reset();
  }, [state]);
  return (
    <form ref={form} action={formAction} className="flex flex-col gap-3" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <MessageBox error={state.fieldErrors?.message} defaultValue={state.ok ? "" : state.values?.message} placeholder="Write a reply..." rows={3} />
      <SubmitButton pendingLabel="Sending...">{label}</SubmitButton>
    </form>
  );
}
