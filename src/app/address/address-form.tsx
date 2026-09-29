"use client";

import { useActionState } from "react";
import type { HomeAddress } from "@/modules/orders";
import type { Circle } from "@/platform/maps";
import { Alert, Field, LocationPicker, SubmitButton } from "@/ui";
import type { FormState } from "../_lib/form-state";
import { searchPlacesAction } from "../_lib/place-actions";
import { saveAddressAction } from "./actions";

export function AddressForm({ current, area, next }: { current: HomeAddress | null; area: Circle | null; next: string }) {
  const [state, action] = useActionState(saveAddressAction, {} as FormState);
  const v = state.values;
  const e = state.fieldErrors;
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="next" value={next} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <LocationPicker
        legend="Where you are"
        gpsFirst
        search={searchPlacesAction}
        area={area}
        defaultValue={current ? { latitude: current.latitude, longitude: current.longitude, accuracyM: current.accuracyM } : null}
        error={e?.latitude}
        intro="At home now? Tap Use my current location. Otherwise search your street or a landmark, then move the map until the red pin is on your place."
        gpsHint="Use this when you are at home."
      />
      <Field label="Address" name="line1" required autoComplete="street-address" placeholder="For example: 12 Ring Road" defaultValue={v?.line1 ?? current?.line1} error={e?.line1} />
      <Field label="Landmark" name="landmark" hint='Helps riders find you, for example "yellow gate opposite the church".' defaultValue={v?.landmark ?? current?.landmark ?? ""} error={e?.landmark} />
      <Field label="Area (optional)" name="area" defaultValue={v?.area ?? current?.area ?? ""} error={e?.area} />
      <SubmitButton pendingLabel="Saving...">Save my address</SubmitButton>
    </form>
  );
}
