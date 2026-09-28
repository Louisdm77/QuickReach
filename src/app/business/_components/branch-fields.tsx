import type { CityOption } from "@/modules/geo";
import { Field, LocationPicker, SelectField } from "@/ui";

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
  return (
    <>
      <Field label={nameLabel} name="branchName" required hint='For example "Bodija" or "Main shop".' defaultValue={values?.branchName} error={errors?.branchName} />
      <SelectField
        label="City"
        name="cityId"
        required
        placeholder="Choose a city"
        options={cities.map((c) => ({ value: c.id, label: `${c.name}, ${c.region}` }))}
        defaultValue={values?.cityId ?? (cities.length === 1 ? cities[0]?.id : undefined)}
        error={errors?.cityId}
      />
      <Field label="Address" name="line1" required autoComplete="street-address" hint="Street, house number or plaza name." defaultValue={values?.line1} error={errors?.line1} />
      <Field label="Area (optional)" name="area" hint="For example Bodija, Ring Road, UI." defaultValue={values?.area} error={errors?.area} />
      <Field label="Landmark" name="landmark" required hint='Something a rider can spot, for example "opposite the mosque, blue gate".' defaultValue={values?.landmark} error={errors?.landmark} />
      <Field label="Phone number for this place" name="phone" type="tel" autoComplete="tel" required hint="Riders call this number when collecting." defaultValue={values?.phone} error={errors?.phone} />
      <LocationPicker error={errors?.latitude ?? errors?.longitude} />
    </>
  );
}
