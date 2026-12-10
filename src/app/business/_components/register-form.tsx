"use client";

import { useActionState, useEffect, useRef } from "react";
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
  const form = useRef<HTMLFormElement>(null);
  const labels: Record<string, string> = { businessName: "Business name", vendorType: "Kind of business", branchName: "Branch name", cityId: "City", line1: "Address", area: "Area", landmark: "Landmark", phone: "Branch phone number", latitude: "Map location", longitude: "Map location", accuracyM: "Map location" };
  const businessKeys = ["businessName", "vendorType"];
  const businessMissing = e ? Object.keys(e).filter((key) => businessKeys.includes(key)).map((key) => labels[key] ?? key) : [];
  const pickupMissing = e ? Object.keys(e).filter((key) => !businessKeys.includes(key)).map((key) => labels[key] ?? key) : [];
  useEffect(() => {
    if (!e || Object.keys(e).length === 0) return;
    const first = Object.keys(e)[0]!;
    const target = first === "latitude" || first === "longitude" || first === "accuracyM"
      ? form.current?.querySelector<HTMLElement>("#location-map")
      : form.current?.querySelector<HTMLElement>(`[name="${first}"]`);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.focus({ preventScroll: true });
  }, [e]);
  return (
    <form ref={form} action={action} className="flex flex-col gap-5" noValidate>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {(businessMissing.length > 0 || pickupMissing.length > 0) && <Alert tone="danger" title="Complete these details before submitting">{businessMissing.length > 0 && <p><a className="font-semibold underline" href="#business-details">Business details:</a> {businessMissing.join(", ")}.</p>}{pickupMissing.length > 0 && <p className="mt-1"><a className="font-semibold underline" href="#pickup-location">Pickup location:</a> {pickupMissing.join(", ")}.</p>}</Alert>}

      <section id="business-details" className="flex flex-col gap-4">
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

      <section id="pickup-location" className="flex flex-col gap-4">
        <h2 className="text-lg font-bold">Where riders pick up</h2>
        <p className="text-sm text-fg-muted">Your shop or kitchen. You can add more places later.</p>
        <BranchFields cities={cities} values={v} errors={e} />
      </section>

      <SubmitButton pendingLabel="Setting up...">Create my business</SubmitButton>
    </form>
  );
}
