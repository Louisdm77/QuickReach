"use client";

import { useState } from "react";
import type { CityOption } from "@/modules/geo";
import { Field, LocationPicker, SelectField } from "@/ui";
import { searchPlacesAction } from "../../_lib/place-actions";

/** The address, contact and map pin fields shared by "register business" and "add branch". */
export function BranchFields({
  cities,
  values,
  errors,
  nameLabel = "Branch name",
}: {
  cities: CityOption[];
  values?: Record<string, string> | undefined;
  errors?: Record<string, string> | undefined;
  nameLabel?: string;
}) {
  const [cityId, setCityId] = useState(values?.cityId ?? (cities.length === 1 ? cities[0]?.id : undefined));
  const city = cities.find((c) => c.id === cityId);
  return (
    <>
      <Field label={nameLabel} name="branchName" required hint='For example "Bodija" or "Main shop".' defaultValue={values?.branchName} error={errors?.branchName} />
      <SelectField
        label="City"
        name="cityId"
        required
        placeholder="Choose a city"
        options={cities.map((c) => ({ value: c.id, label: `${c.name}, ${c.region}` }))}
        value={cityId ?? ""}
        onChange={(e) => setCityId(e.target.value)}
        error={errors?.cityId}
      />
      <Field label="Address" name="line1" required autoComplete="street-address" hint="Street, house number or plaza name." defaultValue={values?.line1} error={errors?.line1} />
      <Field label="Area (optional)" name="area" hint="For example Bodija, Ring Road, UI." defaultValue={values?.area} error={errors?.area} />
      <Field label="Landmark" name="landmark" required hint='Something a rider can spot, for example "opposite the mosque, blue gate".' defaultValue={values?.landmark} error={errors?.landmark} />
      <Field label="Phone number for this place" name="phone" type="tel" autoComplete="tel" required hint="Riders call this number when collecting." defaultValue={values?.phone} error={errors?.phone} />
      <LocationPicker
        gpsFirst
        search={searchPlacesAction}
        key={city?.id ?? "none"}
        defaultValue={values?.latitude && values?.longitude ? { latitude: Number(values.latitude), longitude: Number(values.longitude), accuracyM: null } : null}
        error={errors?.latitude ?? errors?.longitude}
        center={city?.center ?? null}
        area={city?.deliveryArea ?? null}
        intro="Search your address or a landmark, then move the map until the red pin is exactly on your shop. Riders use this pin to find you."
        gpsHint="Best if you are standing at the branch right now."
      />
    </>
  );
}
