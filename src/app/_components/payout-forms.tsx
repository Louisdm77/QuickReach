"use client";

import { useActionState, useState } from "react";
import { Alert, Button, Field, FormProblems, SelectField } from "@/ui";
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
      <FormProblems />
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
      <Button type="submit" disabled={pending}>
        {pending ? "Sending..." : "Withdraw to my bank"}
      </Button>
      <FormProblems />
    </form>
  );
}
