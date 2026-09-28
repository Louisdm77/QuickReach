"use client";

import { useActionState } from "react";
import type { CityOption } from "@/modules/geo";
import type { VendorTypeOption } from "@/modules/organizations";
import { Alert, Field, SelectField, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { registerBusinessAction } from "../actions";
import { BranchFields } from "./branch-fields";

export function RegisterBusinessForm({ cities, vendorTypes }: { cities: CityOption[]; vendorTypes: VendorTypeOption[] }) {
  const [state, action] = useActionState(registerBusinessAction, {} as FormState);
  const v = state.values;
  const e = state.fieldErrors;
  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}

      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-bold">Your business</h2>
        <Field label="Business name" name="businessName" required defaultValue={v?.businessName} error={e?.businessName} />
        <SelectField
          label="Kind of business"
          name="vendorType"
          required
          placeholder="Choose one"
          options={vendorTypes.map((t) => ({ value: t.code, label: t.name }))}
          defaultValue={v?.vendorType}
          error={e?.vendorType}
        />
        {/* Deliveries only for now; the marketplace is not open yet. */}
        <input type="hidden" name="usesLogistics" value="on" />
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-bold">Where riders pick up</h2>
        <p className="text-sm text-fg-muted">Your shop or kitchen. You can add more places later.</p>
        <BranchFields cities={cities} values={v} errors={e} />
      </section>

      <SubmitButton pendingLabel="Setting up...">Create my business</SubmitButton>
    </form>
  );
}
