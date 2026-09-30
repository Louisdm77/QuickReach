"use client";

import { useRouter } from "next/navigation";
import { useActionState, useRef, useState } from "react";
import { PRODUCT_SIZES } from "@/modules/catalog";
import { Alert, Checkbox, Field, SelectField, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { finishProductPhotoAction, startProductPhotoAction } from "../product-actions";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

/** Add or edit one product. */
export function ProductForm({
  action,
  initial,
  submitLabel,
}: {
  action: Action;
  initial?: { name: string; description: string | null; price: string; sizeClass: string; active: boolean; soldOut: boolean; options: string };
  submitLabel: string;
}) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const v = state.values;
  const e = state.fieldErrors;
  return (
    <form action={formAction} className="flex flex-col gap-3" key={state.ok && !initial ? state.message : "form"}>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      <Field label="Name" name="name" required defaultValue={v?.name ?? initial?.name} error={e?.name} placeholder="For example: Jollof rice and chicken" />
      <Field label="Price (₦)" name="price" inputMode="decimal" required defaultValue={v?.price ?? initial?.price} error={e?.price} placeholder="2500" />
      <SelectField label="Package size" name="sizeClass" options={PRODUCT_SIZES} defaultValue={v?.sizeClass ?? initial?.sizeClass ?? "small"} error={e?.sizeClass} />
      <Field label="Description (optional)" name="description" defaultValue={v?.description ?? initial?.description ?? ""} error={e?.description} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="field-options" className="text-sm font-bold">
          Options with their own price (optional)
        </label>
        <textarea
          id="field-options"
          name="options"
          rows={3}
          defaultValue={v?.options ?? initial?.options ?? ""}
          placeholder={"Large, 3500\nWith extra meat, 4000"}
          aria-describedby="field-options-hint"
          className={`rounded-[var(--radius-md)] border bg-bg px-4 py-3 text-base outline-none focus:border-primary ${e?.options ? "border-danger" : "border-border"}`}
        />
        <p id="field-options-hint" className="text-sm text-fg-muted">
          One per line: the name, a comma, then the price. Customers choose the main price above or one of these.
        </p>
        {e?.options && <p className="text-sm text-danger">{e.options}</p>}
      </div>
      <Checkbox name="active" label="Customers can order this now" defaultChecked={initial ? initial.active : true} />
      <Checkbox name="soldOut" label="Sold out for now" hint="Customers still see it, marked sold out, but can't order it." defaultChecked={initial?.soldOut ?? false} />
      <SubmitButton pendingLabel="Saving...">{submitLabel}</SubmitButton>
    </form>
  );
}

async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  return blob && blob.size < file.size ? blob : file;
}

/** Take or choose a product photo; it is shrunk on the phone, then uploaded. */
export function ProductPhoto({ organizationId, slug, productId, hasPhoto }: { organizationId: string; slug: string; productId: string; hasPhoto: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    setBusy("Preparing...");
    try {
      const body = await shrink(file);
      const type = body.type || file.type;
      const start = await startProductPhotoAction(organizationId, productId, type, body.size);
      if (!start.ok) throw new Error(start.error);
      setBusy("Uploading...");
      const res = await fetch(start.uploadUrl, { method: "PUT", headers: { "content-type": type, "x-upsert": "false" }, body });
      if (!res.ok) throw new Error("The upload didn't work. Check your internet and try again.");
      const done = await finishProductPhotoAction(organizationId, slug, productId, start.path);
      if (!done.ok) throw new Error(done.error);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload didn't work.");
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <input
        ref={input}
        id={`photo-${productId}`}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />
      <label htmlFor={`photo-${productId}`} className={`cursor-pointer text-sm font-semibold text-primary ${busy ? "pointer-events-none opacity-60" : ""}`}>
        {busy ?? (hasPhoto ? "Change photo" : "Add a photo")}
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Opening hours: "open whenever my shop is on", or times for each day. */
export function HoursForm({ action, initial }: { action: Action; initial: { weekday: number; opens: string; closes: string }[] }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const [setHours, setSetHours] = useState(initial.length > 0);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      <input type="hidden" name="setHours" value={setHours ? "1" : "0"} />
      <div className="flex flex-col gap-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" name="mode" checked={!setHours} onChange={() => setSetHours(false)} className="h-5 w-5" />
          Open whenever my shop is on
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="mode" checked={setHours} onChange={() => setSetHours(true)} className="h-5 w-5" />
          Only at set times
        </label>
      </div>
      {setHours && (
        <ul className="flex flex-col gap-2">
          {DAYS.map((day, d) => {
            const h = initial.find((x) => x.weekday === d);
            return (
              <li key={day} className="grid grid-cols-[1fr_auto_auto] items-center gap-2 text-sm">
                <label className="flex items-center gap-2 font-bold">
                  <input type="checkbox" name={`open${d}`} defaultChecked={initial.length === 0 ? d !== 0 : Boolean(h)} className="h-5 w-5" />
                  {day}
                </label>
                <input type="time" name={`opens${d}`} defaultValue={h?.opens ?? "08:00"} aria-label={`${day} opens`} className="min-h-11 rounded-[var(--radius-md)] border border-border bg-bg px-2" />
                <input type="time" name={`closes${d}`} defaultValue={h?.closes ?? "20:00"} aria-label={`${day} closes`} className="min-h-11 rounded-[var(--radius-md)] border border-border bg-bg px-2" />
              </li>
            );
          })}
        </ul>
      )}
      <SubmitButton pendingLabel="Saving...">Save opening hours</SubmitButton>
    </form>
  );
}
