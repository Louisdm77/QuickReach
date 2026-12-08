"use client";

import { useActionState, useEffect, useState } from "react";
import { SIZE_OPTIONS } from "@/modules/logistics";
import { distanceKm } from "@/platform/maps";
import { format, fromDto } from "@/platform/money";
import { Alert, Button, Field, LocationPicker, SelectField, SubmitButton } from "@/ui";
import { confirmDeliveryAction, type DeliveryFormState, quoteDeliveryAction } from "../delivery-actions";
import { searchPlacesAction } from "../../_lib/place-actions";

type Branch = { id: string; name: string; latitude: number; longitude: number; area: { latitude: number; longitude: number; radiusKm: number } | null };

export function DeliveryRequestForm({ organizationId, slug, branches }: { organizationId: string; slug: string; branches: Branch[] }) {
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const branch = branches.find((b) => b.id === branchId);
  const [quoted, quoteAction, quoting] = useActionState(quoteDeliveryAction.bind(null, organizationId), {} as DeliveryFormState);
  const [confirmed, confirmAction, confirming] = useActionState(confirmDeliveryAction.bind(null, organizationId, slug), {} as DeliveryFormState);
  // Show whichever step answered most recently (its message and the values it echoed back).
  const latest = (confirmed.at ?? 0) > (quoted.at ?? 0) ? confirmed : quoted;
  const v = latest.values;
  const e = latest.fieldErrors;
  const quote = quoted.quote;

  useEffect(() => {
    if (!e || Object.keys(e).length === 0) return;
    const firstField = Object.keys(e)[0]!;
    const targetId = firstField === "latitude" || firstField === "longitude" || firstField === "accuracyM"
      ? "field-location"
      : `field-${firstField}`;
    const target = document.getElementById(targetId);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });

    // Field renders the input with id="field-${firstField}"; its wrapper
    // is not assigned an id. Focus that exact control rather than guessing
    // the first focusable element inside an unrelated container.
    const controlId = firstField === "latitude" || firstField === "longitude" || firstField === "accuracyM"
      ? "location-map"
      : `field-${firstField}`;
    const control = document.getElementById(controlId);
    control?.focus({ preventScroll: true });
  }, [latest.at, e]);

  const fieldLabels: Record<string, string> = {
    branchId: "Pickup branch",
    recipientName: "Customer name",
    recipientPhone: "Customer phone",
    line1: "Delivery address",
    area: "Area",
    landmark: "Landmark",
    instructions: "Rider instructions",
    latitude: "Exact map location",
    longitude: "Exact map location",
    accuracyM: "Exact map location",
    sizeClass: "Package size",
    priority: "Delivery speed",
  };
  const missingLabels = e ? [...new Set(Object.keys(e).map((key) => fieldLabels[key] ?? key))] : [];

  return (
    <form action={quoteAction} className="flex flex-col gap-5" noValidate>
      {latest.error && <Alert tone="danger">{latest.error}</Alert>}
      {missingLabels.length > 0 && (
        <Alert tone="danger" title="Please check the highlighted fields">
          Complete or correct: {missingLabels.join(", ")}. We have moved you to the first field that needs attention.
        </Alert>
      )}

      <section className="flex flex-col gap-4">
        <h2 className="font-semibold">Pickup</h2>
        <SelectField
          label="Collect from branch"
          name="branchId"
          required
          options={branches.map((b) => ({ value: b.id, label: b.name }))}
          value={branchId}
          onChange={(e) => setBranchId(e.target.value)}
          error={e?.branchId}
        />
        {branch?.area && distanceKm(branch.area, branch) > branch.area.radiusKm && (
          <Alert tone="warning" title="This branch's pin is outside the delivery area">
            Its map pin is {Math.round(distanceKm(branch.area, branch))} km from the centre of the area. If the pin is in the wrong place, fix it under
            &quot;Pin in the wrong place?&quot; on your business page.
          </Alert>
        )}
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="font-semibold">Customer</h2>
        <Field label="Customer name" name="recipientName" required autoComplete="off" defaultValue={v?.recipientName} error={e?.recipientName} />
        <Field label="Customer phone" name="recipientPhone" type="tel" required autoComplete="off" hint="The rider calls this number on arrival." defaultValue={v?.recipientPhone} error={e?.recipientPhone} />
        <Field label="Delivery address" name="line1" required autoComplete="off" defaultValue={v?.line1} error={e?.line1} />
        <Field label="Area (optional)" name="area" defaultValue={v?.area} error={e?.area} />
        <Field label="Landmark" name="landmark" required hint='For example "yellow gate opposite the church".' defaultValue={v?.landmark} error={e?.landmark} />
        <Field label="Instructions for the rider (optional)" name="instructions" defaultValue={v?.instructions} error={e?.instructions} />
        <LocationPicker
          search={searchPlacesAction}
          error={e?.latitude ?? e?.longitude}
          area={branch?.area ?? null}
          pickup={branch ? { latitude: branch.latitude, longitude: branch.longitude, label: branch.name } : null}
          intro="Search the customer's address or a landmark near them, then check the red pin is on the right place (move the map to adjust). You can also paste the location they send you on WhatsApp (under Other ways)."
          gpsHint="Only if you are at the customer's place right now. Otherwise the pin lands where you are."
        />
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="font-semibold">Package</h2>
        <SelectField label="Size" name="sizeClass" required options={SIZE_OPTIONS} defaultValue={v?.sizeClass ?? "small"} error={e?.sizeClass} />
        <Field label="What is it? (optional)" name="packageDescription" hint="For example: 2 plates of jollof rice." defaultValue={v?.packageDescription} error={e?.packageDescription} />
        <Field label="Your order number (optional)" name="externalReference" hint="From WhatsApp, Instagram or your own records. Stops you booking the same order twice." defaultValue={v?.externalReference} error={e?.externalReference} />
        <SelectField
          label="Speed"
          name="priority"
          options={[
            { value: "standard", label: "Standard" },
            { value: "express", label: "Express (if available)" },
          ]}
          defaultValue={v?.priority ?? "standard"}
        />
      </section>

      {!quote && <SubmitButton pendingLabel="Getting price...">Get price</SubmitButton>}

      {quote && (
        <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border-2 border-primary p-4" aria-live="polite">
          <h2 className="font-semibold">Price</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {quote.lines.map((l) => (
              <li key={l.label} className="flex justify-between gap-4">
                <span>{l.label}</span>
                <span className="tabular-nums">{format(fromDto(l.amount))}</span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between border-t border-border pt-2 text-lg font-bold">
            <span>Total</span>
            <span className="tabular-nums">{format(fromDto(quote.total))}</span>
          </p>
          <p className="text-xs text-fg-muted">
            Based on about {quote.distanceKm} km by road{quote.estimatedDistance ? " (estimated)" : ""}. Price held for 15 minutes. If you change the details, get a new price.
          </p>
          <input type="hidden" name="quoteId" value={quote.quoteId} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" formAction={confirmAction} disabled={confirming || quoting}>
              {confirming ? "Booking..." : "Confirm and request a rider"}
            </Button>
            <Button type="submit" variant="secondary" disabled={confirming || quoting}>
              {quoting ? "Updating..." : "Update price"}
            </Button>
          </div>
        </section>
      )}
    </form>
  );
}
