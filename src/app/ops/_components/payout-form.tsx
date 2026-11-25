"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Alert, Button, Field, FormProblems } from "@/ui";
import type { FormState } from "../../_lib/form-state";

/** Record a bank transfer made to a rider. */
export function PayoutForm({
  action,
  owed,
  back = "/ops/payouts",
}: {
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  owed: string;
  back?: "/ops/payouts" | "/ops/business-pay";
}) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  if (state.ok) return <Alert tone="success">{state.message}</Alert>;
  const stepUp = state.error?.includes("authenticator code");
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state.error && (
        <Alert tone="danger">
          {state.error}{" "}
          {stepUp && (
            <Link className="font-medium underline" href={`/mfa/verify?next=${back}`}>
              Confirm code
            </Link>
          )}
        </Alert>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount paid (₦)" name="amount" inputMode="decimal" defaultValue={state.values?.amount ?? owed} error={state.fieldErrors?.amount} />
        <Field label="Transfer reference or note" name="note" defaultValue={state.values?.note} error={state.fieldErrors?.note} placeholder="For example: GTB transfer 28 Sept" />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : "Record payment"}
      </Button>
      <FormProblems />
    </form>
  );
}
