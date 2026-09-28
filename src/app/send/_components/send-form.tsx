"use client";

import { useActionState } from "react";
import { SIZE_OPTIONS } from "@/modules/logistics";
import type { Circle } from "@/platform/maps";
import { format, fromDto } from "@/platform/money";
import { Alert, Button, Field, LocationPicker, SelectField, SubmitButton } from "@/ui";
import { searchPlacesAction } from "../../_lib/place-actions";
import { placeSendAction, quoteSendAction, type SendState } from "../actions";

/** Send a package: where from, where to, what it is. Price, then pay online. */
export function SendForm({ area, defaultName }: { area: Circle | null; defaultName: string }) {
  const [quoted, quoteAction, quoting] = useActionState(quoteSendAction, {} as SendState);
  const [placed, placeAction, placing] = useActionState(placeSendAction, {} as SendState);
  const latest = (placed.at ?? 0) > (quoted.at ?? 0) ? placed : quoted;
  const v = latest.values;
  const e = latest.fieldErrors;
  const quote = quoted.quote;

  return (
    <form action={quoteAction} className="flex flex-col gap-6" noValidate>
      {latest.error && <Alert tone="danger">{latest.error}</Alert>}

      <section className="flex flex-col gap-4">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-sm text-bg">1</span> Pickup: where the rider collects it
        </h2>
        <Field label="Your name" name="senderName" required autoComplete="name" defaultValue={v?.senderName ?? defaultName} error={e?.senderName} />
        <Field label="Your phone number" name="senderPhone" type="tel" required autoComplete="tel" hint="The rider calls this number to collect the package." defaultValue={v?.senderPhone} error={e?.senderPhone} />
        <Field label="Pickup address" name="pickupLine1" required defaultValue={v?.pickupLine1} error={e?.pickupLine1} />
        <Field label="Area (optional)" name="pickupArea" defaultValue={v?.pickupArea} error={e?.pickupArea} />
        <Field label="Landmark" name="pickupLandmark" required hint='For example "blue gate beside the pharmacy".' defaultValue={v?.pickupLandmark} error={e?.pickupLandmark} />
        <LocationPicker
          fieldPrefix="pickup"
          legend="Pickup location"
          search={searchPlacesAction}
          area={area}
          error={e?.pickupLatitude ?? e?.pickupLongitude}
          intro="Search the pickup address or a landmark, then move the map until the red pin is exactly on the place."
          gpsHint="Use this if you are at the pickup place now."
        />
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-sm text-bg">2</span> Drop-off: who it&apos;s for
        </h2>
        <Field label="Their name" name="recipientName" required autoComplete="off" defaultValue={v?.recipientName} error={e?.recipientName} />
        <Field
          label="Their phone number"
          name="recipientPhone"
          type="tel"
          required
          autoComplete="off"
          hint="They get a text with a tracking link and the code to give the rider."
          defaultValue={v?.recipientPhone}
          error={e?.recipientPhone}
        />
        <Field label="Delivery address" name="line1" required autoComplete="off" defaultValue={v?.line1} error={e?.line1} />
        <Field label="Area (optional)" name="area" defaultValue={v?.area} error={e?.area} />
        <Field label="Landmark" name="landmark" required hint='For example "yellow gate opposite the church".' defaultValue={v?.landmark} error={e?.landmark} />
        <Field label="Instructions for the rider (optional)" name="instructions" defaultValue={v?.instructions} error={e?.instructions} />
        <LocationPicker
          legend="Drop-off location"
          search={searchPlacesAction}
          area={area}
          error={e?.latitude ?? e?.longitude}
          intro="Search the delivery address or a landmark near it, then move the map until the red pin is exactly on the place."
          gpsHint="Only if you are at the delivery place right now."
        />
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-sm text-bg">3</span> The package
        </h2>
        <Field label="What are you sending?" name="packageDescription" required placeholder="For example: a phone charger" defaultValue={v?.packageDescription} error={e?.packageDescription} />
        <SelectField label="Size" name="sizeClass" required options={SIZE_OPTIONS} defaultValue={v?.sizeClass ?? "small"} error={e?.sizeClass} />
      </section>

      {!quote && <SubmitButton pendingLabel="Working out the price...">See price</SubmitButton>}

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
            About {quote.distanceKm} km by road (estimated). Price held for 15 minutes. You pay on Paystack&apos;s secure page, then we send a rider. If you
            change the details, update the price.
          </p>
          {!quote.canPay && <Alert tone="warning">Online payment isn&apos;t switched on yet, so packages can&apos;t be sent. Please try again later.</Alert>}
          <input type="hidden" name="quoteId" value={quote.quoteId} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" formAction={placeAction} disabled={placing || quoting || !quote.canPay}>
              {placing ? "Opening payment..." : `Pay ${format(fromDto(quote.total))} and send`}
            </Button>
            <Button type="submit" variant="secondary" disabled={placing || quoting}>
              {quoting ? "Updating..." : "Update price"}
            </Button>
          </div>
        </section>
      )}
    </form>
  );
}
