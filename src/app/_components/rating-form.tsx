"use client";

import { useActionState, useState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../_lib/form-state";

type Action = (previous: FormState, form: FormData) => Promise<FormState>;

function StarPicker({ name, label }: { name: string; label: string }) {
  const [rating, setRating] = useState(0);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-semibold">{label}</legend>
      <input type="hidden" name={name} value={rating || ""} />
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((value) => (
          <button key={value} type="button" onClick={() => setRating(value)} aria-label={`Rate ${value} stars`} aria-pressed={rating === value} className={`flex h-11 w-11 items-center justify-center text-3xl ${value <= rating ? "text-accent" : "text-border"}`}>
            ★
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** A customer can rate the shop, rider, or both after a completed order. */
export function RatingForm({ action, shopName, riderName, showShop, showRider, heading = "How was your order?" }: {
  action: Action;
  shopName: string;
  riderName: string | null;
  showShop: boolean;
  showRider: boolean;
  heading?: string;
}) {
  const [state, formAction] = useActionState(action, {} as FormState);
  if (state.ok) return <Alert tone="success">Thanks. Your rating has been saved.</Alert>;
  return (
    <form action={formAction} className="flex flex-col gap-4 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
      <div>
        <h2 className="font-bold">{heading}</h2>
        <p className="text-sm text-fg-muted">Your feedback helps customers choose with confidence.</p>
      </div>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {showShop && <StarPicker name="shopRating" label={`Rate ${shopName}`} />}
      {showRider && <StarPicker name="riderRating" label={`Rate your rider${riderName ? `, ${riderName}` : ""}`} />}
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Comment (optional)</span>
        <textarea name="comment" rows={3} maxLength={500} placeholder="Share a little about your experience..." className="rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-base" />
      </label>
      <SubmitButton pendingLabel="Sending rating...">Submit rating</SubmitButton>
    </form>
  );
}
