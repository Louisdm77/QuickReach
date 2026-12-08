"use client";

import { useActionState, useState } from "react";
import { Alert, Button, Field, SelectField } from "@/ui";
import type { FormState } from "../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Choose the bank and type the account number; the bank tells us the name on it. */
export function BankAccountForm({ action, banks, hasAccount }: { action: Action; banks: { name: string; code: string }[]; hasAccount: boolean }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const [open, setOpen] = useState(!hasAccount);
  if (!open) {
    return (
      <button type="button" className="w-fit text-sm font-semibold text-primary underline" onClick={() => setOpen(true)}>
        Change bank account
      </button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <SelectField
        label="Your bank"
        name="bankCode"
        required
        placeholder="Choose your bank"
        options={banks.map((b) => ({ value: b.code, label: b.name }))}
        defaultValue={state.values?.bankCode}
        error={state.fieldErrors?.bankCode}
      />
      <Field
        label="Account number"
        name="accountNumber"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        required
        hint="10 digits. We check the name on the account with your bank."
        defaultValue={state.values?.accountNumber}
        error={state.fieldErrors?.accountNumber}
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Checking with your bank..." : "Save bank account"}
      </Button>
    </form>
  );
}

/** Withdraw some or all of the balance to the saved bank account. */
export function WithdrawForm({ action, available }: { action: Action; available: string }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <Field label="Amount (₦)" name="amount" inputMode="decimal" required defaultValue={state.values?.amount ?? available} error={state.fieldErrors?.amount} />
      <Field label="Your six-digit withdrawal PIN" name="pin" inputMode="numeric" autoComplete="off" maxLength={6} required />
      <Button type="submit" disabled={pending}>
        {pending ? "Sending..." : "Withdraw to my bank"}
      </Button>
    </form>
  );
}

/** A private PIN belongs to the person, not to the branch. */
export function WithdrawalPinForm({ action, hasPin }: { action: Action; hasPin: boolean }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border p-3">
      <div>
        <h3 className="font-semibold">{hasPin ? "Change withdrawal PIN" : "Set your withdrawal PIN"}</h3>
        <p className="mt-1 text-xs text-fg-muted">This PIN is personal to your Deliverr login. Never share it with other branch users.</p>
      </div>
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {hasPin && <Field label="Current PIN" name="currentPin" inputMode="numeric" autoComplete="off" maxLength={6} required />}
      <Field label="New six-digit PIN" name="pin" inputMode="numeric" autoComplete="new-password" maxLength={6} required />
      <Field label="Confirm new PIN" name="confirmPin" inputMode="numeric" autoComplete="new-password" maxLength={6} required />
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : hasPin ? "Change PIN" : "Set PIN"}
      </Button>
    </form>
  );
}
