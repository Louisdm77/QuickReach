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

// Monday first, the way people think of the week (0 = Sunday in the data).
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
type Day = { open: boolean; opens: string; closes: string };

const PRESETS: { label: string; days: number[]; opens: string; closes: string }[] = [
  { label: "Mon to Sat, 8am to 8pm", days: [1, 2, 3, 4, 5, 6], opens: "08:00", closes: "20:00" },
  { label: "Every day, 8am to 8pm", days: [0, 1, 2, 3, 4, 5, 6], opens: "08:00", closes: "20:00" },
  { label: "Every day, 24 hours", days: [0, 1, 2, 3, 4, 5, 6], opens: "00:00", closes: "24:00" },
];

/**
 * Opening hours, made quick: tap a ready-made choice, or tap the days you open
 * and set one opening and closing time. "Different times on some days" opens
 * a line per day.
 */
export function HoursForm({ action, initial }: { action: Action; initial: { weekday: number; opens: string; closes: string }[] }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const start = (d: number): Day => {
    const h = initial.find((x) => x.weekday === d);
    return h ? { open: true, opens: h.opens, closes: h.closes } : { open: initial.length === 0 && d !== 0, opens: "08:00", closes: "20:00" };
  };
  const [days, setDays] = useState<Day[]>(() => [0, 1, 2, 3, 4, 5, 6].map(start));
  const openDays = days.map((d, i) => (d.open ? i : -1)).filter((i) => i >= 0);
  const first = days[openDays[0] ?? 1]!;
  const sameTimes = openDays.every((i) => days[i]!.opens === first.opens && days[i]!.closes === first.closes);
  const [perDay, setPerDay] = useState(!sameTimes);

  const set = (i: number, patch: Partial<Day>) => setDays((all) => all.map((d, k) => (k === i ? { ...d, ...patch } : d)));
  const setAllTimes = (patch: Partial<Day>) => setDays((all) => all.map((d) => ({ ...d, ...patch })));
  const preset = (p: (typeof PRESETS)[number]) => {
    setDays([0, 1, 2, 3, 4, 5, 6].map((d) => ({ open: p.days.includes(d), opens: p.opens, closes: p.closes })));
    setPerDay(false);
  };
  const timeInput = "min-h-12 rounded-[var(--radius-md)] border border-border bg-bg px-3 text-base";

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      {[0, 1, 2, 3, 4, 5, 6].map((d) => (
        <span key={d} hidden>
          <input type="hidden" name={`open${d}`} value={days[d]!.open ? "1" : "0"} />
          <input type="hidden" name={`opens${d}`} value={days[d]!.opens} />
          <input type="hidden" name={`closes${d}`} value={days[d]!.closes === "23:59" ? "24:00" : days[d]!.closes} />
        </span>
      ))}

      <div className="flex flex-col gap-2">
        <p className="text-sm font-bold">Quick choice</p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button key={p.label} type="button" onClick={() => preset(p)} className="min-h-11 rounded-full border-2 border-border bg-bg px-4 text-sm font-bold active:scale-95">
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-bold">Days you&apos;re open</p>
        <div className="grid grid-cols-7 gap-1">
          {WEEK.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={days[d]!.open}
              aria-label={DAY_NAMES[d]}
              onClick={() => set(d, { open: !days[d]!.open })}
              className={`min-h-12 rounded-[var(--radius-md)] text-sm font-bold ${days[d]!.open ? "bg-primary text-primary-fg" : "border-2 border-border bg-bg text-fg-muted"}`}
            >
              {SHORT[d]}
            </button>
          ))}
        </div>
      </div>

      {!perDay ? (
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-bold">
            Opens at
            <input type="time" value={first.opens} onChange={(e) => setAllTimes({ opens: e.target.value })} className={timeInput} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-bold">
            Closes at
            <input type="time" value={first.closes === "24:00" ? "23:59" : first.closes} onChange={(e) => setAllTimes({ closes: e.target.value })} className={timeInput} />
          </label>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {WEEK.filter((d) => days[d]!.open).map((d) => (
            <li key={d} className="grid grid-cols-[3.5rem_1fr_1fr] items-center gap-2 text-sm">
              <span className="font-bold">{SHORT[d]}</span>
              <input type="time" aria-label={`${DAY_NAMES[d]} opens`} value={days[d]!.opens} onChange={(e) => set(d, { opens: e.target.value })} className={timeInput} />
              <input
                type="time"
                aria-label={`${DAY_NAMES[d]} closes`}
                value={days[d]!.closes === "24:00" ? "23:59" : days[d]!.closes}
                onChange={(e) => set(d, { closes: e.target.value })}
                className={timeInput}
              />
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => setPerDay(!perDay)} className="w-fit text-sm font-bold text-primary underline">
        {perDay ? "Use the same times every day" : "Different times on some days?"}
      </button>

      <SubmitButton pendingLabel="Saving...">Save opening hours</SubmitButton>
    </form>
  );
}
