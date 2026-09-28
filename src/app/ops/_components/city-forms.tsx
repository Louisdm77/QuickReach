"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Alert, Button, Field, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

function Result({ state, next }: { state: FormState; next: string }) {
  return (
    <>
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      {state.error && (
        <Alert tone="danger">
          {state.error}
          {state.error.includes("authenticator code again") && (
            <>
              {" "}
              <Link className="font-medium underline" href={`/mfa/verify?next=${encodeURIComponent(next)}`}>
                Confirm code
              </Link>
            </>
          )}
        </Alert>
      )}
    </>
  );
}

export function DeliveryAreaForm({ action, center, radiusKm, next }: { action: Action; center: { latitude: number; longitude: number }; radiusKm: number | null; next: string }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <Result state={state} next={next} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Centre latitude" name="latitude" inputMode="decimal" defaultValue={String(center.latitude)} />
        <Field label="Centre longitude" name="longitude" inputMode="decimal" defaultValue={String(center.longitude)} />
        <Field label="Radius (km)" name="radiusKm" inputMode="decimal" defaultValue={radiusKm !== null ? String(radiusKm) : "20"} error={state.fieldErrors?.radiusKm} />
      </div>
      <p className="text-sm text-fg-muted">
        Deliveries are accepted within this distance of the centre point.{" "}
        <a className="text-primary underline" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps?q=${center.latitude},${center.longitude}`}>
          See the centre on a map
        </a>
      </p>
      <SubmitButton pendingLabel="Saving...">Save delivery area</SubmitButton>
    </form>
  );
}

export function PricesForm({ action, current, next }: { action: Action; current: Record<string, string>; next: string }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const v = state.values ?? current;
  const e = state.fieldErrors;
  const money = (name: string, label: string, hint?: string) => (
    <Field label={label} name={name} inputMode="decimal" defaultValue={v[name] ?? ""} error={e?.[name]} {...(hint ? { hint } : {})} />
  );
  return (
    <form action={formAction} className="flex flex-col gap-3" key={state.ok ? state.message : "prices"}>
      <Result state={state} next={next} />
      <div className="grid gap-3 sm:grid-cols-3">
        {money("baseFee", "Base fee (₦)", "Charged on every delivery.")}
        {money("perKm", "Per km (₦)", "Road distance, estimated.")}
        {money("minimum", "Minimum charge (₦)")}
        {money("maximum", "Maximum charge (₦, optional)")}
        {money("express", "Express surcharge (₦, optional)")}
        {money("large", "Large package surcharge (₦, optional)")}
      </div>
      <input type="hidden" name="bulky" value="" />
      <p className="text-sm text-fg-muted">
        Saving creates a new price version that applies to new quotes immediately. Deliveries already requested keep the price they were quoted.
      </p>
      <SubmitButton pendingLabel="Saving...">Save prices</SubmitButton>
    </form>
  );
}

export function CityStatusForm({ action, status, ready, next }: { action: Action; status: string; ready: boolean; next: string }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <Result state={state} next={next} />
      <div className="flex flex-wrap gap-2">
        {status !== "pilot" && (
          <Button type="submit" name="status" value="pilot" disabled={pending || !ready}>
            Open for pilot
          </Button>
        )}
        {(status === "pilot" || status === "live") && (
          <Button type="submit" name="status" value="paused" variant="secondary" disabled={pending}>
            Pause deliveries
          </Button>
        )}
      </div>
      {!ready && <p className="text-sm text-fg-muted">Save a delivery area and prices first.</p>}
    </form>
  );
}
