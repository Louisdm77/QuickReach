"use client";

import { useActionState, useRef, useState } from "react";
import { Alert, Button, Field, SelectField } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { shrinkImage } from "../../_lib/shrink-image";
import { startDeliveryPhotoUploadAction } from "../job-actions";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** A 4-digit handover code. Wrong codes are counted on the server. */
export function CodeForm({ action, reference, label, hint, button }: { action: Action; reference: string; label: string; hint: string; button: string }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  return (
    <form action={formAction} className="flex flex-col gap-3" key={state.ok ? "done" : "code"}>
      <input type="hidden" name="reference" value={reference} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      <Field
        label={label}
        name="code"
        hint={hint}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{4}"
        maxLength={4}
        required
        error={state.fieldErrors?.code}
      />
      <Button type="submit" fullWidth disabled={pending} aria-disabled={pending}>
        {pending ? "Checking..." : button}
      </Button>
    </form>
  );
}

/**
 * The hand-over at the drop-off: a photo of the receiver holding the package
 * (when photos are required), then the delivery code. The photo goes straight
 * to storage; the form only carries where it was saved.
 */
export function DropoffForm({ action, reference, photoRequired }: { action: Action; reference: string; photoRequired: boolean }) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ path: string; preview: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  async function upload(file: File) {
    setPhotoError(null);
    setBusy("Preparing photo...");
    try {
      const body = await shrinkImage(file);
      const type = body.type || file.type || "image/jpeg";
      const start = await startDeliveryPhotoUploadAction(reference, type, body.size);
      if (!start.ok) throw new Error(start.error);
      setBusy("Uploading photo...");
      const res = await fetch(start.uploadUrl, { method: "PUT", headers: { "content-type": type, "x-upsert": "false" }, body });
      if (!res.ok) throw new Error("The photo didn't upload. Check your internet and try again.");
      setPhoto({ path: start.path, preview: URL.createObjectURL(body) });
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : "The photo didn't upload. Please try again.");
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  const needPhoto = photoRequired && !photo;
  return (
    <form action={formAction} className="flex flex-col gap-4" key={state.ok ? "done" : "code"}>
      <input type="hidden" name="reference" value={reference} />
      <input type="hidden" name="photo" value={photo?.path ?? ""} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {photoRequired && (
        <div className="flex flex-col gap-2">
          <p className="font-bold">1. Photo of the receiver with the package</p>
          <p className="text-sm text-fg-muted">
            Ask first: &ldquo;Can I take a photo of you with your package, to show it was delivered?&rdquo; If they say no, take a photo of the package in their hands
            instead.
          </p>
          {photoError && (
            <p className="text-sm font-bold text-danger" role="alert">
              {photoError}
            </p>
          )}
          {photo && (
            // eslint-disable-next-line @next/next/no-img-element -- a local preview of the photo just taken
            <img src={photo.preview} alt="The photo you took" className="max-h-56 w-full rounded-[var(--radius-md)] border border-border object-cover" />
          )}
          <input
            ref={input}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            id={`photo-${reference}`}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
          <label
            htmlFor={`photo-${reference}`}
            className={`inline-flex min-h-12 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border-2 px-4 font-bold ${
              photo ? "border-border text-fg" : "border-primary text-primary"
            } ${busy ? "pointer-events-none opacity-60" : "hover:bg-surface"}`}
          >
            {busy ?? (photo ? "✓ Photo taken. Take it again" : "Take photo")}
          </label>
        </div>
      )}
      <Field
        label={photoRequired ? "2. Delivery code" : "Delivery code"}
        name="code"
        hint="Ask the customer for their 4-digit delivery code, then hand over the package."
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{4}"
        maxLength={4}
        required
        error={state.fieldErrors?.code}
      />
      <Button type="submit" fullWidth disabled={pending || needPhoto || busy !== null} aria-disabled={pending || needPhoto || busy !== null}>
        {pending ? "Checking..." : needPhoto ? "Take the photo first" : "Confirm delivery"}
      </Button>
    </form>
  );
}

/** Hand a job back before pickup. Hidden behind a link so it is not pressed by accident. */
export function ReleaseForm({ action, reference, reasons }: { action: Action; reference: string; reasons: { value: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  if (!open) {
    return (
      <button type="button" className="text-sm text-fg-muted underline" onClick={() => setOpen(true)}>
        I can&apos;t do this job
      </button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-border p-4">
      <input type="hidden" name="reference" value={reference} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <SelectField label="Why are you handing it back?" name="reason" options={reasons} placeholder="Choose a reason" required error={state.fieldErrors?.reason} />
      <p className="text-sm text-fg-muted">The job goes back to other riders. Please only do this if you really can&apos;t finish it.</p>
      <div className="flex gap-2">
        <Button type="submit" variant="danger" disabled={pending}>
          {pending ? "Handing back..." : "Hand back the job"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
          Keep the job
        </Button>
      </div>
    </form>
  );
}

/**
 * "I can't deliver it": what happened, and how many times they called the
 * receiver. Hidden behind a link so it isn't pressed by accident.
 */
export function CantDeliverForm({ action, reference, reasons }: { action: Action; reference: string; reasons: { value: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  if (!open) {
    return (
      <button type="button" className="text-sm font-semibold text-fg-muted underline" onClick={() => setOpen(true)}>
        I can&apos;t deliver it
      </button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-warning p-4">
      <input type="hidden" name="reference" value={reference} />
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <SelectField label="What happened?" name="reason" options={reasons} placeholder="Choose one" required error={state.fieldErrors?.reason} />
      <Field label="How many times did you call the receiver?" name="calls" type="number" inputMode="numeric" min={0} max={20} defaultValue="0" error={state.fieldErrors?.calls} hint="If they're not answering, call at least twice first." />
      <Field label="Anything else? (needed for 'Another reason')" name="note" maxLength={300} error={state.fieldErrors?.note} />
      <p className="text-sm text-fg-muted">
        We&apos;ll tell the sender straight away. Wait about 10 minutes for the receiver (they can still give you the delivery code). If nobody comes,
        bring the package back.
      </p>
      <div className="flex gap-2">
        <Button type="submit" variant="danger" disabled={pending}>
          {pending ? "Sending..." : "Report it"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
          Keep trying
        </Button>
      </div>
    </form>
  );
}
