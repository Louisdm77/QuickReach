"use client";

import { useActionState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;
const field = "rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary";

/** Add someone to the admin team (they must already have a Dehlivar account). */
export function AddStaffForm({ action, roles, cities }: { action: Action; roles: { value: string; name: string; does: string }[]; cities: { id: string; name: string }[] }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const v = state.ok ? undefined : state.values;
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2" noValidate>
      {state.error && <div className="sm:col-span-2"><Alert tone="danger">{state.error}</Alert></div>}
      {state.ok && state.message && <div className="sm:col-span-2"><Alert tone="success">{state.message}</Alert></div>}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Their email</span>
        <input name="email" type="email" required defaultValue={v?.email} placeholder="The email they signed up with" className={field} />
        {state.fieldErrors?.email && <span className="text-danger">{state.fieldErrors.email}</span>}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Role</span>
        <select name="role" required defaultValue={v?.role ?? "ops_agent"} className={field}>
          {roles.map((r) => (
            <option key={r.value} value={r.value}>
              {r.name}: {r.does}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Cities</span>
        <select name="cityId" defaultValue={v?.cityId ?? ""} className={field}>
          <option value="">All cities</option>
          {cities.map((c) => (
            <option key={c.id} value={c.id}>
              Only {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Reason</span>
        <input name="reason" required minLength={5} maxLength={300} defaultValue={v?.reason} placeholder="For example: new support hire" className={field} />
        {state.fieldErrors?.reason && <span className="text-danger">{state.fieldErrors.reason}</span>}
      </label>
      <div className="sm:col-span-2">
        <SubmitButton pendingLabel="Adding...">Add to team</SubmitButton>
      </div>
    </form>
  );
}

/** Remove one role, with a reason. */
export function RemoveRoleForm({ action, label }: { action: Action; label: string }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  if (state.ok) return <Alert tone="success">{state.message}</Alert>;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold text-danger">Remove {label}</summary>
      <form action={formAction} className="mt-2 flex flex-col gap-2" noValidate>
        {state.error && <Alert tone="danger">{state.error}</Alert>}
        <input name="reason" required minLength={5} maxLength={300} defaultValue={state.values?.reason} placeholder="Why? For example: left the company" className={field} />
        {state.fieldErrors?.reason && <span className="text-danger">{state.fieldErrors.reason}</span>}
        <SubmitButton pendingLabel="Removing..." variant="danger">
          Remove role
        </SubmitButton>
      </form>
    </details>
  );
}
