"use client";

import { useActionState } from "react";
import type { CityOption } from "@/modules/geo";
import type { VendorTypeOption } from "@/modules/organizations";
import { Alert, Checkbox, Field, SelectField, SubmitButton } from "@/ui";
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
        <h2 className="font-semibold">About your business</h2>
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
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-medium">How will you use QuickReach?</legend>
          <Checkbox
            name="usesLogistics"
            label="Deliver my orders"
            hint="I get orders on WhatsApp, Instagram, by phone or in my shop, and want QuickReach riders to deliver them."
            defaultChecked={v ? v.usesLogistics === "true" : true}
            error={e?.usesLogistics}
          />
          <Checkbox
            name="sellsOnMarketplace"
            label="Sell on the QuickReach marketplace"
            hint="Customers find my business in the QuickReach app and order from me."
            defaultChecked={v?.sellsOnMarketplace === "true"}
          />
        </fieldset>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="font-semibold">Your first branch</h2>
        <p className="text-sm text-fg-muted">Where riders collect orders. You can add more branches later.</p>
        <BranchFields cities={cities} values={v} errors={e} />
      </section>

      <SubmitButton pendingLabel="Submitting...">Submit for review</SubmitButton>
      <p className="text-sm text-fg-muted">QuickReach checks every business before it can take orders or request riders.</p>
    </form>
  );
}
