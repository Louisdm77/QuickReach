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
  initial?: { name: string; description: string | null; price: string; sizeClass: string; active: boolean; options: string };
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
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-bold">Other sizes or choices (optional)</span>
        <span className="text-sm text-fg-muted">
          One per line: the name, a comma, then its price. For example &quot;Large, 3500&quot;. Customers then choose between the price above (shown as
          &quot;Regular&quot;) and these.
        </span>
        <textarea
          name="options"
          rows={3}
          defaultValue={v?.options ?? initial?.options ?? ""}
          placeholder={"Large, 3500\nFamily pack, 7000"}
          aria-invalid={e?.options ? true : undefined}
          className={`rounded-[var(--radius-md)] border bg-bg px-4 py-2 text-base outline-none focus:border-primary ${e?.options ? "border-danger" : "border-border"}`}
        />
        {e?.options && <span className="text-sm text-danger">{e.options}</span>}
      </label>
      <SelectField label="Package size" name="sizeClass" options={PRODUCT_SIZES} defaultValue={v?.sizeClass ?? initial?.sizeClass ?? "small"} error={e?.sizeClass} />
      <Field label="Description (optional)" name="description" defaultValue={v?.description ?? initial?.description ?? ""} error={e?.description} />
      <Checkbox name="active" label="Customers can order this now" defaultChecked={initial ? initial.active : true} />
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
