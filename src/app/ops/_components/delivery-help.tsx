"use client";

import { useActionState } from "react";
import { Alert, Button, FormProblems } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { opsDeliveryAction } from "../delivery-actions";

/** Admin fixes for one delivery. A reason is required and kept in the history. */
export function DeliveryHelp({ reference, canCancel, canRelease, canUnlock }: { reference: string; canCancel: boolean; canRelease: boolean; canUnlock: boolean }) {
  const [state, action, pending] = useActionState(opsDeliveryAction, {} as FormState);
  if (state.ok) return <Alert tone="success">{state.message}</Alert>;
  if (!canCancel && !canRelease && !canUnlock) return <p className="text-sm text-fg-muted">Nothing to fix from here. Call the rider or business if needed.</p>;
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="reference" value={reference} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">Reason (kept in the history)</span>
        <input
          name="reason"
          required
          minLength={3}
          maxLength={300}
          placeholder="For example: rider not answering calls"
          className="min-h-11 rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-base"
        />
        {state.fieldErrors?.reason && <span className="text-danger">{state.fieldErrors.reason}</span>}
      </label>
      <div className="flex flex-wrap gap-2">
        {canUnlock && (
          <Button type="submit" name="op" value="unlock" disabled={pending}>
            Unlock codes
          </Button>
        )}
        {canRelease && (
          <Button type="submit" name="op" value="release" variant="secondary" disabled={pending}>
            Remove rider
          </Button>
        )}
        {canCancel && (
          <Button type="submit" name="op" value="cancel" variant="danger" disabled={pending}>
            Cancel delivery
          </Button>
        )}
      </div>
      <FormProblems />
    </form>
  );
}
