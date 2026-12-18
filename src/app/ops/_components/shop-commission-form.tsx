"use client";

import { useActionState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;
const field = "rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary";

/** Set one shop's own commission rate, or put it back on the main rate. */
export function ShopCommissionForm({ action, shops, mainPercent }: { action: Action; shops: { organizationId: string; shop: string }[]; mainPercent: number }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const v = state.ok ? undefined : state.values;
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2" noValidate>
      {state.error && <div className="sm:col-span-2"><Alert tone="danger">{state.error}</Alert></div>}
      {state.ok && state.message && <div className="sm:col-span-2"><Alert tone="success">{state.message}</Alert></div>}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Shop</span>
        <select name="organizationId" defaultValue={v?.organizationId ?? ""} className={field}>
          <option value="">Choose a shop</option>
          {shops.map((s) => (
            <option key={s.organizationId} value={s.organizationId}>
              {s.shop}
            </option>
          ))}
        </select>
        {state.fieldErrors?.organizationId && <span className="text-danger">{state.fieldErrors.organizationId}</span>}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">What to do</span>
        <select name="intent" defaultValue={v?.intent ?? "set"} className={field}>
          <option value="set">Give it its own rate</option>
          <option value="reset">Put it back on the main rate ({mainPercent}%)</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Its commission (%)</span>
        <input name="commission" inputMode="decimal" defaultValue={v?.commission} placeholder="For example 8 (not needed to put it back)" className={field} />
        {state.fieldErrors?.commission && <span className="text-danger">{state.fieldErrors.commission}</span>}
      </label>
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        <span className="font-semibold">Reason</span>
        <input name="reason" required minLength={5} maxLength={300} defaultValue={v?.reason} placeholder="For example: launch partner, agreed 5% for 3 months" className={field} />
        {state.fieldErrors?.reason && <span className="text-danger">{state.fieldErrors.reason}</span>}
      </label>
      <div className="sm:col-span-2">
        <SubmitButton pendingLabel="Saving...">Save</SubmitButton>
      </div>
    </form>
  );
}
