"use client";

import { useActionState } from "react";
import { VEHICLE_LABELS, type VehicleType } from "@/modules/fleet";
import type { CityOption } from "@/modules/geo";
import { Alert, Field, SelectField, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { applyAsRiderAction } from "../actions";

export function RiderApplyForm({ cities, vehicleTypes }: { cities: CityOption[]; vehicleTypes: VehicleType[] }) {
  const [state, action] = useActionState(applyAsRiderAction, {} as FormState);
  const v = state.values;
  const e = state.fieldErrors;
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <Field label="Phone number" name="phone" type="tel" autoComplete="tel" required hint="We'll call this number to arrange your checks." defaultValue={v?.phone} error={e?.phone} />
      <SelectField
        label="City you will ride in"
        name="cityId"
        required
        placeholder="Choose a city"
        options={cities.map((c) => ({ value: c.id, label: `${c.name}, ${c.region}` }))}
        defaultValue={v?.cityId ?? (cities.length === 1 ? cities[0]?.id : undefined)}
        error={e?.cityId}
      />
      <SelectField
        label="Vehicle"
        name="vehicleType"
        required
        options={vehicleTypes.map((t) => ({ value: t, label: VEHICLE_LABELS[t] }))}
        defaultValue={v?.vehicleType ?? vehicleTypes[0]}
        hint={vehicleTypes.length === 1 ? "We're starting with motorcycles only." : undefined}
        error={e?.vehicleType}
      />
      <Field label="Plate number" name="plateNumber" required autoCapitalize="characters" hint="As on the plate, for example ABC-123DE." defaultValue={v?.plateNumber} error={e?.plateNumber} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Make (optional)" name="make" hint="e.g. Bajaj" defaultValue={v?.make} error={e?.make} />
        <Field label="Model (optional)" name="model" hint="e.g. Boxer" defaultValue={v?.model} error={e?.model} />
        <Field label="Colour (optional)" name="color" defaultValue={v?.color} error={e?.color} />
      </div>
      <SubmitButton pendingLabel="Submitting...">Submit application</SubmitButton>
      <p className="text-sm text-fg-muted">
        Next, QuickReach will contact you to check your ID, rider&apos;s permit and vehicle papers in person.
      </p>
    </form>
  );
}
