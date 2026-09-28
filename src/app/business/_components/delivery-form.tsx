"use client";

import { useActionState } from "react";
import { SIZE_OPTIONS } from "@/modules/logistics";
import { format, fromDto } from "@/platform/money";
import { Alert, Button, Field, LocationPicker, SelectField, SubmitButton } from "@/ui";
import { confirmDeliveryAction, type DeliveryFormState, quoteDeliveryAction } from "../delivery-actions";

type Branch = { id: string; name: string };

export function DeliveryRequestForm({ organizationId, slug, branches }: { organizationId: string; slug: string; branches: Branch[] }) {
  const [quoted, quoteAction, quoting] = useActionState(quoteDeliveryAction.bind(null, organizationId), {} as DeliveryFormState);
  const [confirmed, confirmAction, confirming] = useActionState(confirmDeliveryAction.bind(null, organizationId, slug), {} as DeliveryFormState);
  // Show whichever step answered most recently (its message and the values it echoed back).
  const latest = (confirmed.at ?? 0) > (quoted.at ?? 0) ? confirmed : quoted;
  const v = latest.values;
  const e = latest.fieldErrors;
  const quote = quoted.quote;

  return (
    <form action={quoteAction} className="flex flex-col gap-5" noValidate>
      {latest.error && <Alert tone="danger">{latest.error}</Alert>}

      <section className="flex flex-col gap-4">
        <h2 className="font-semibold">Pickup</h2>
        <SelectField
          label="Collect from branch"
          name="branchId"
          required
          options={branches.map((b) => ({ value: b.id, label: b.name }))}
          defaultValue={v?.branchId ?? branches[0]?.id}
          error={e?.branchId}
        />
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="font-semibold">Customer</h2>
        <Field label="Customer name" name="recipientName" required autoComplete="off" defaultValue={v?.recipientName} error={e?.recipientName} />
        <Field label="Customer phone" name="recipientPhone" type="tel" required autoComplete="off" hint="The rider calls this number on arrival." defaultValue={v?.recipientPhone} error={e?.recipientPhone} />
        <Field label="Delivery address" name="line1" required autoComplete="off" defaultValue={v?.line1} error={e?.line1} />
        <Field label="Area (optional)" name="area" defaultValue={v?.area} error={e?.area} />
        <Field label="Landmark" name="landmark" required hint='For example "yellow gate opposite the church".' defaultValue={v?.landmark} error={e?.landmark} />
        <Field label="Instructions for the rider (optional)" name="instructions" defaultValue={v?.instructions} error={e?.instructions} />
        <p className="text-sm text-fg-muted">Ask the customer to send their location on WhatsApp, then paste it below.</p>
        <LocationPicker error={e?.latitude ?? e?.longitude} />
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
            Based on about {quote.distanceKm} km by road (estimated). Price held for 15 minutes. If you change the details, get a new price.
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
