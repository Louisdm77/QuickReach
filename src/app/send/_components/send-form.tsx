"use client";

import { useActionState, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { HomeAddress } from "@/modules/orders";
import type { Circle } from "@/platform/maps";
import { format, fromDto } from "@/platform/money";
import { Alert, Button, Field, LocationPicker } from "@/ui";
import { searchPlacesAction } from "../../_lib/place-actions";
import { placeSendAction, quoteSendAction, type SendState } from "../actions";

type Step = "pickup" | "dropoff" | "package";
const STEPS: Step[] = ["pickup", "dropoff", "package"];

/** Which fields belong to which step (to check a step, and to open the step with a server error). */
const STEP_FIELDS: Record<Step, string[]> = {
  pickup: ["senderName", "senderPhone", "pickupLine1", "pickupLandmark", "pickupLatitude"],
  dropoff: ["recipientName", "recipientPhone", "line1", "landmark", "latitude"],
  package: ["packageDescription", "sizeClass"],
};

const SIZES = [
  { value: "envelope", label: "Envelope", hint: "Letters and documents.", icon: "M3 6h18v12H3ZM3 7l9 6 9-6" },
  { value: "small", label: "Small", hint: "Fits in a bag: a phone, clothes, a food pack.", icon: "M4 8 12 4l8 4v8l-8 4-8-4ZM4 8l8 4 8-4M12 12v8" },
  { value: "medium", label: "Medium", hint: "A carton, like shoes or a small appliance.", icon: "M3 7l9-4 9 4v10l-9 4-9-4ZM3 7l9 4 9-4M12 11v10" },
  { value: "large", label: "Large", hint: "Needs the rider's carrier box.", icon: "M2 6h20v14H2ZM2 10h20M9 14h6" },
] as const;

/**
 * Send a package in three short steps: pickup, drop-off, the package (with the
 * price). Every step stays in the page (off screen when not shown), so the maps
 * and what was typed are kept when going back and forth.
 */
export function SendForm({ area, defaultName, defaultPhone = "", home = null }: { area: Circle | null; defaultName: string; defaultPhone?: string; home?: HomeAddress | null }) {
  const [quoted, quoteAction, quoting] = useActionState(quoteSendAction, {} as SendState);
  const [placed, placeAction, placing] = useActionState(placeSendAction, {} as SendState);
  const latest = (placed.at ?? 0) > (quoted.at ?? 0) ? placed : quoted;
  const v = latest.values;
  const e = latest.fieldErrors;
  const [quoteStale, setQuoteStale] = useState(false);
  const quote = quoteStale ? null : quoted.quote;
  const [step, setStep] = useState<Step>("pickup");
  const [missing, setMissing] = useState<string | null>(null);
  const [size, setSize] = useState<string>(v?.sizeClass ?? "small");
  const [summary, setSummary] = useState({ from: home?.line1 ?? "", to: "" });
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (quoted.quote && quoted.at) setQuoteStale(false);
  }, [quoted.at, quoted.quote]);

  // A server error sends the person back to the step that needs fixing.
  useEffect(() => {
    if (!latest.fieldErrors) return;
    const first = STEPS.find((s) => STEP_FIELDS[s].some((f) => latest.fieldErrors?.[f] || latest.fieldErrors?.[f.replace("Latitude", "Longitude")]));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to the server's answer
    if (first) setStep(first);
  }, [latest.fieldErrors, latest.at]);

  function readSummary() {
    if (!form.current) return;
    const data = new FormData(form.current);
    const text = (k: string) => String(data.get(k) ?? "").trim();
    setSummary({ from: text("pickupLine1"), to: [text("recipientName"), text("line1")].filter(Boolean).join(" · ") });
  }

  function go(next: Step) {
    if (!form.current) return;
    const data = new FormData(form.current);
    const at = STEPS.indexOf(step);
    // Moving forward: check this step's must-haves first.
    if (STEPS.indexOf(next) > at) {
      const empty = STEP_FIELDS[step].filter((f) => String(data.get(f) ?? "").trim() === "");
      if (empty.length > 0) {
        setMissing(empty.some((f) => f.endsWith("atitude")) ? "Set the location on the map, and fill in the boxes marked above." : "Fill in the boxes above to continue.");
        return;
      }
    }
    setMissing(null);
    readSummary();
    setStep(next);
  }

  // Each new step starts at the top of the screen. This runs right after the
  // step is drawn, and jumps (no smooth scrolling, which phones sometimes skip),
  // so the screen is never left looking at the empty space below a short step.
  const firstStep = useRef(true);
  useLayoutEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    window.scrollTo(0, 0);
  }, [step]);

  // Steps not being shown stay in the page (so their maps and what was typed are
  // kept) but take up no space at all, so they can't make the page longer.
  const hidden = (s: Step) => (step === s ? "" : "pointer-events-none invisible absolute left-0 top-0 h-0 w-full overflow-hidden");

  return (
    <form ref={form} action={quoteAction} className="relative flex flex-col gap-5" noValidate onChange={(event) => { readSummary(); const target = event.target; if (target instanceof HTMLInputElement && ["pickupLatitude", "pickupLongitude", "latitude", "longitude", "sizeClass"].includes(target.name)) setQuoteStale(true); }}>
      {/* Route summary: tap a stop to change it. */}
      <div className="flex flex-col rounded-[var(--radius-lg)] border border-border bg-bg px-4 py-1">
        <RouteRow
          dot={<span className="h-3.5 w-3.5 shrink-0 rounded-full bg-primary ring-4 ring-primary-soft" />}
          label="Pick up from"
          value={summary.from || "Add the pickup"}
          current={step === "pickup"}
          onClick={() => go("pickup")}
          border
        />
        <RouteRow
          dot={
            <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-danger" aria-hidden>
              <path d="M12 22s-7-6.3-7-12a7 7 0 0 1 14 0c0 5.7-7 12-7 12Z" />
            </svg>
          }
          label="Deliver to"
          value={summary.to || "Add the drop-off"}
          current={step === "dropoff"}
          onClick={() => go("dropoff")}
        />
      </div>

      <ol className="grid grid-cols-3 gap-2" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className="flex flex-col gap-1.5" aria-current={step === s ? "step" : undefined}>
            <span className={`h-1.5 rounded-full ${STEPS.indexOf(step) >= i ? "bg-primary" : "bg-border"}`} />
            <span className={`text-xs ${step === s ? "font-bold" : "text-fg-muted"}`}>{["Pickup", "Drop-off", "Package"][i]}</span>
          </li>
        ))}
      </ol>

      {latest.error && <Alert tone="danger">{latest.error}</Alert>}

      <section className={`flex flex-col gap-4 ${hidden("pickup")}`} aria-hidden={step !== "pickup"} inert={step !== "pickup"}>
        <h2 className="text-xl font-extrabold">Where should the rider collect it?</h2>
        <Field label="Your name" name="senderName" required autoComplete="name" defaultValue={v?.senderName ?? defaultName} error={e?.senderName} />
        <Field label="Your phone number" name="senderPhone" type="tel" required autoComplete="tel" hint="The rider calls this number to collect the package." defaultValue={v?.senderPhone ?? defaultPhone} error={e?.senderPhone} />
        <Field label="Pickup address" name="pickupLine1" required defaultValue={v?.pickupLine1 ?? home?.line1} error={e?.pickupLine1} />
        <Field label="Landmark" name="pickupLandmark" required hint='For example "blue gate beside the pharmacy".' defaultValue={v?.pickupLandmark ?? home?.landmark ?? ""} error={e?.pickupLandmark} />
        <Field label="Area (optional)" name="pickupArea" defaultValue={v?.pickupArea ?? home?.area ?? ""} error={e?.pickupArea} />
        <LocationPicker
          fieldPrefix="pickup"
          legend="Pickup location"
          defaultValue={home ? { latitude: home.latitude, longitude: home.longitude, accuracyM: home.accuracyM } : null}
          search={searchPlacesAction}
          area={area}
          error={e?.pickupLatitude ?? e?.pickupLongitude}
          intro="Search the pickup address or a landmark, then move the map until the red pin is exactly on the place."
          gpsHint="Use this if you are at the pickup place now."
        />
        {step === "pickup" && missing && <Alert tone="warning">{missing}</Alert>}
        <Button type="button" onClick={() => go("dropoff")} fullWidth>
          Next: drop-off
        </Button>
      </section>

      <section className={`flex flex-col gap-4 ${hidden("dropoff")}`} aria-hidden={step !== "dropoff"} inert={step !== "dropoff"}>
        <h2 className="text-xl font-extrabold">Who is it for?</h2>
        <Field label="Their name" name="recipientName" required autoComplete="off" defaultValue={v?.recipientName} error={e?.recipientName} />
        <Field
          label="Their phone number"
          name="recipientPhone"
          type="tel"
          required
          autoComplete="off"
          hint="You'll get their delivery code to send them, with a tracking link. They give the code to the rider."
          defaultValue={v?.recipientPhone}
          error={e?.recipientPhone}
        />
        <Field label="Delivery address" name="line1" required autoComplete="off" defaultValue={v?.line1} error={e?.line1} />
        <Field label="Landmark" name="landmark" required hint='For example "yellow gate opposite the church".' defaultValue={v?.landmark} error={e?.landmark} />
        <Field label="Area (optional)" name="area" defaultValue={v?.area} error={e?.area} />
        <Field label="Instructions for the rider (optional)" name="instructions" defaultValue={v?.instructions} error={e?.instructions} />
        <LocationPicker
          legend="Drop-off location"
          search={searchPlacesAction}
          area={area}
          error={e?.latitude ?? e?.longitude}
          intro="Search the delivery address or a landmark near it, then move the map until the red pin is exactly on the place."
          gpsHint="Only if you are at the delivery place right now."
        />
        {step === "dropoff" && missing && <Alert tone="warning">{missing}</Alert>}
        <div className="grid grid-cols-[auto_1fr] gap-2">
          <Button type="button" variant="secondary" onClick={() => go("pickup")}>
            Back
          </Button>
          <Button type="button" onClick={() => go("package")}>
            Next: the package
          </Button>
        </div>
      </section>

      <section className={`flex flex-col gap-5 ${hidden("package")}`} aria-hidden={step !== "package"} inert={step !== "package"}>
        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-2.5 font-display text-xl font-extrabold">How big is it?</legend>
          <div className="grid grid-cols-4 gap-2">
            {SIZES.map((s) => (
              <label
                key={s.value}
                className={`flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[var(--radius-md)] border-2 px-1 py-3 text-center text-sm font-bold transition ${
                  size === s.value ? "border-fg bg-accent-soft" : "border-border bg-bg"
                }`}
              >
                <input type="radio" name="sizeClass" value={s.value} checked={size === s.value} onChange={() => { setSize(s.value); setQuoteStale(true); }} className="sr-only" />
                <svg viewBox="0 0 24 24" className="h-7 w-7 fill-none stroke-current" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={s.icon} />
                </svg>
                {s.label}
              </label>
            ))}
          </div>
          <p className="text-sm text-fg-muted">{SIZES.find((s) => s.value === size)?.hint}</p>
          {e?.sizeClass && <p className="text-sm text-danger">{e.sizeClass}</p>}
        </fieldset>
        <Field label="What are you sending?" name="packageDescription" required placeholder="For example: a phone charger" defaultValue={v?.packageDescription} error={e?.packageDescription} />

        <div className="flex items-start gap-3 rounded-[var(--radius-md)] bg-primary-soft p-4 text-sm">
          <svg viewBox="0 0 24 24" className="mt-0.5 h-5 w-5 shrink-0 fill-none stroke-primary" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="4" y="10" width="16" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
          </svg>
          <span>You give the rider a pickup code. You also get the receiver&apos;s delivery code to send them (WhatsApp or text); they give it to the rider.</span>
        </div>

        {!quote ? (
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <Button type="button" variant="secondary" onClick={() => go("dropoff")}>
              Back
            </Button>
            <Button type="submit" disabled={quoting}>
              {quoting ? "Working out the price..." : "See price"}
            </Button>
          </div>
        ) : (
          <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border-2 border-fg bg-bg p-4" aria-live="polite">
            <ul className="flex flex-col gap-1 text-sm">
              {quote.lines.map((l) => (
                <li key={l.label} className="flex justify-between gap-4">
                  <span className="text-fg-muted">{l.label}</span>
                  <span className="tabular-nums">{format(fromDto(l.amount))}</span>
                </li>
              ))}
            </ul>
            <p className="flex items-baseline justify-between border-t border-border pt-2">
              <span className="text-sm text-fg-muted">About {quote.distanceKm} km by road{quote.estimatedDistance ? " (estimated)" : ""} · price held 15 min</span>
              <span className="font-display text-2xl font-extrabold tabular-nums">{format(fromDto(quote.total))}</span>
            </p>
            {!quote.canPay && <Alert tone="warning">Online payment isn&apos;t switched on yet, so packages can&apos;t be sent. Please try again later.</Alert>}
            <input type="hidden" name="quoteId" value={quote.quoteId} />
            <Button type="submit" formAction={placeAction} disabled={placing || quoting || !quote.canPay} fullWidth>
              {placing ? "Opening payment..." : "Pay and send"}
              {!placing && (
                <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              )}
            </Button>
            <Button type="submit" variant="ghost" disabled={placing || quoting}>
              {quoting ? "Updating..." : "Changed something? Update the price"}
            </Button>
          </section>
        )}
      </section>
    </form>
  );
}

function RouteRow({ dot, label, value, current, onClick, border = false }: { dot: React.ReactNode; label: string; value: string; current: boolean; onClick: () => void; border?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`flex min-h-16 items-center gap-3 py-3 text-left ${border ? "border-b border-border" : ""}`} aria-current={current ? "step" : undefined}>
      {dot}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs font-medium text-fg-muted">{label}</span>
        <span className={`truncate text-[15px] font-bold ${current ? "text-primary" : ""}`}>{value}</span>
      </span>
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-none stroke-fg-muted" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m9 18 6-6-6-6" />
      </svg>
    </button>
  );
}
