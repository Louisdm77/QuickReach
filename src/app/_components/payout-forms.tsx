"use client";

import { useActionState, useState } from "react";
import { Alert, Button, Field, SelectField } from "@/ui";
import type { FormState } from "../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Choose the bank and type the account number; the bank tells us the name on it. */
export function BankAccountForm({ action, banks, hasAccount }: { action: Action; banks: { name: string; code: string }[]; hasAccount: boolean }) {
  const [open, setOpen] = useState(!hasAccount);
  const [state, formAction, pending] = useActionState(async (previous: FormState, form: FormData) => {
    const next = await action(previous, form);
    if (next.ok) setOpen(false);
    return next;
  }, {} as FormState);

  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-border bg-bg p-3">
      {!open ? (
        <>
          {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
          <button type="button" className="flex min-h-10 items-center justify-between gap-3 text-left text-sm font-semibold text-primary" onClick={() => setOpen(true)} aria-expanded="false">
            <span>{hasAccount || state.ok ? "Change bank account" : "Add bank account"}</span>
            <span aria-hidden>＋</span>
          </button>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-semibold">{hasAccount ? "Change bank account" : "Add bank account"}</h3>
            {hasAccount && <button type="button" className="text-sm font-semibold text-primary" onClick={() => setOpen(false)}>Close</button>}
          </div>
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
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={pending}>{pending ? "Checking with your bank..." : "Save bank account"}</Button>
              {hasAccount && <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>}
            </div>
          </form>
        </>
      )}
    </section>
  );
}

/** Withdraw some or all of the balance to the saved bank account. */
export function WithdrawForm({ action, available, disabled = false }: { action: Action; available: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(async (previous: FormState, form: FormData) => {
    const next = await action(previous, form);
    if (next.ok) setOpen(false);
    return next;
  }, {} as FormState);

  return (
    <section className="flex flex-col gap-2">
      {!open ? (
        <>
          {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
          <Button type="button" disabled={disabled} onClick={() => setOpen(true)}>Withdraw funds</Button>
        </>
      ) : (
        <form action={formAction} className="flex flex-col gap-3 rounded-2xl border border-primary/20 bg-primary-soft/30 p-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-semibold">Withdraw to your bank</h3>
            <button type="button" className="text-sm font-semibold text-primary" onClick={() => setOpen(false)}>Close</button>
          </div>
          {state.error && <Alert tone="danger">{state.error}</Alert>}
          <Field label="Amount (₦)" name="amount" inputMode="decimal" required defaultValue={state.values?.amount ?? available} error={state.fieldErrors?.amount} />
          <Field label="Your six-digit withdrawal PIN" name="pin" inputMode="numeric" autoComplete="off" maxLength={6} required />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending || disabled}>{pending ? "Sending..." : "Confirm withdrawal"}</Button>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      )}
    </section>
  );
}

/** A private PIN belongs to the person, not to the branch. */
export function WithdrawalPinForm({ action, hasPin }: { action: Action; hasPin: boolean }) {
  const [open, setOpen] = useState(!hasPin);
  const [state, formAction, pending] = useActionState(async (previous: FormState, form: FormData) => {
    const next = await action(previous, form);
    if (next.ok) setOpen(false);
    return next;
  }, {} as FormState);

  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-border bg-bg p-3">
      {!open ? (
        <>
          {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
          <button type="button" className="flex min-h-10 items-center justify-between gap-3 text-left text-sm font-semibold text-primary" onClick={() => setOpen(true)} aria-expanded="false">
            <span>{hasPin || state.ok ? "Change withdrawal PIN" : "Set withdrawal PIN"}</span>
            <span aria-hidden>＋</span>
          </button>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold">{hasPin ? "Change withdrawal PIN" : "Set your withdrawal PIN"}</h3>
              <p className="mt-1 text-xs text-fg-muted">This PIN is personal to your Dehlivar login. Never share it with other branch users.</p>
            </div>
            {hasPin && <button type="button" className="text-sm font-semibold text-primary" onClick={() => setOpen(false)}>Close</button>}
          </div>
          <form action={formAction} className="flex flex-col gap-3">
            {state.error && <Alert tone="danger">{state.error}</Alert>}
            {hasPin && <Field label="Current PIN" name="currentPin" inputMode="numeric" autoComplete="off" maxLength={6} required />}
            <Field label="New six-digit PIN" name="pin" inputMode="numeric" autoComplete="new-password" maxLength={6} required />
            <Field label="Confirm new PIN" name="confirmPin" inputMode="numeric" autoComplete="new-password" maxLength={6} required />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={pending}>{pending ? "Saving..." : hasPin ? "Change PIN" : "Set PIN"}</Button>
              {hasPin && <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>}
            </div>
          </form>
        </>
      )}
    </section>
  );
}
