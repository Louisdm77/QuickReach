"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Alert, Button, Field, MapView, SubmitButton } from "@/ui";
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
  // Controlled so the circle on the map follows the numbers, and tapping the map moves the centre.
  const [lat, setLat] = useState(String(center.latitude));
  const [lng, setLng] = useState(String(center.longitude));
  const [radius, setRadius] = useState(radiusKm !== null ? String(radiusKm) : "20");
  const circle = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && Number(radius) > 0
    ? { latitude: Number(lat), longitude: Number(lng), radiusKm: Number(radius) }
    : null;
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <Result state={state} next={next} />
      <MapView
        center={center}
        zoom={10}
        circle={circle}
        markers={circle ? [{ latitude: circle.latitude, longitude: circle.longitude, label: "Centre", tone: "pin" }] : []}
        onPick={(p) => {
          setLat(p.latitude.toFixed(6));
          setLng(p.longitude.toFixed(6));
        }}
        fitOnce
        label="Map of the delivery area. Tap to move the centre."
        className="h-80"
      />
      <p className="text-sm text-fg-muted">Tap the map to move the centre. Change the radius to make the circle bigger or smaller, then save.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Centre latitude" name="latitude" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} />
        <Field label="Centre longitude" name="longitude" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} />
        <Field label="Radius (km)" name="radiusKm" inputMode="decimal" value={radius} onChange={(e) => setRadius(e.target.value)} error={state.fieldErrors?.radiusKm} />
      </div>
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
      <Field
        label="Rider gets (% of the delivery fee)"
        name="riderShare"
        inputMode="decimal"
        defaultValue={v.riderShare ?? "80"}
        error={e?.riderShare}
        hint="Dehlivar keeps the rest. Applies to deliveries booked from now on."
      />
      <Field label="Service fee (% of delivery fee)" name="serviceFeePercent" inputMode="decimal" defaultValue={v.serviceFeePercent ?? "5"} error={e?.serviceFeePercent} hint="Calculated as a percentage of the delivery charge. All of it goes to Dehlivar; rider pay is not affected. Set 0 for no service fee." />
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
