"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { VEHICLE_LABELS, type VehicleType } from "@/modules/fleet";
import type { CityOption } from "@/modules/geo";
import { Alert, Field, SelectField } from "@/ui";
import { finishRiderPhotoUploadAction } from "../document-actions";
import { applyAsRiderAction } from "../actions";

async function preparePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  return blob ?? file;
}

export function RiderApplyForm({ cities, vehicleTypes }: { cities: CityOption[]; vehicleTypes: VehicleType[] }) {
  const router = useRouter();
  const photoInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string> | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formElement = event.currentTarget;
    const file = photoInput.current?.files?.[0];
    if (!file) {
      setError("A clear photo of your face is required to apply.");
      photoInput.current?.focus();
      return;
    }
    setError(null);
    setFieldErrors(null);
    setPending(true);
    try {
      const photo = await preparePhoto(file);
      if (photo.size > 5 * 1024 * 1024) throw new Error("Your photo must be 5 MB or smaller.");
      const data = new FormData(formElement);
      data.delete("photo"); // Upload the prepared blob directly to storage, not through the server action.
      data.set("photoType", photo.type || "image/jpeg");
      data.set("photoSize", String(photo.size));
      const result = await applyAsRiderAction(data);
      if (!result.ok) {
        setFieldErrors(result.fieldErrors ?? null);
        throw new Error(result.error);
      }
      const uploaded = await fetch(result.uploadUrl, {
        method: "PUT",
        headers: { "content-type": photo.type || "image/jpeg", "x-upsert": "false" },
        body: photo,
      });
      if (!uploaded.ok) throw new Error("Your application was created, but the photo upload failed. Sign in and upload it from your rider dashboard.");
      const saved = await finishRiderPhotoUploadAction(result.path);
      if (!saved.ok) throw new Error("Your application was created, but we couldn't save the photo. Sign in and upload it from your rider dashboard.");
      router.replace("/rider?applied=1");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We couldn't submit your application. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {error && <Alert tone="danger">{error}</Alert>}
      <Field label="Phone number" name="phone" type="tel" autoComplete="tel" required hint="We'll call this number to arrange your checks." error={fieldErrors?.phone} />
      <SelectField
        label="City you will ride in"
        name="cityId"
        required
        placeholder="Choose a city"
        options={cities.map((city) => ({ value: city.id, label: `${city.name}, ${city.region}` }))}
        defaultValue={cities.length === 1 ? cities[0]?.id : undefined}
        error={fieldErrors?.cityId}
      />
      <SelectField
        label="Vehicle"
        name="vehicleType"
        required
        options={vehicleTypes.map((type) => ({ value: type, label: VEHICLE_LABELS[type] }))}
        defaultValue={vehicleTypes[0]}
        hint={vehicleTypes.length === 1 ? "We're starting with motorcycles only." : undefined}
        error={fieldErrors?.vehicleType}
      />
      <Field label="Plate number" name="plateNumber" required autoCapitalize="characters" hint="As on the plate, for example ABC-123DE." error={fieldErrors?.plateNumber} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Make (optional)" name="make" hint="e.g. Bajaj" />
        <Field label="Model (optional)" name="model" hint="e.g. Boxer" />
        <Field label="Colour (optional)" name="color" />
      </div>
      <div className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
        <label htmlFor="rider-signup-photo" className="font-semibold">Your face photo <span className="text-danger">*</span></label>
        <p className="text-sm text-fg-muted">Required. Upload a clear, recent photo showing your face. Customers will see this on your rider profile. JPG, PNG or WebP, up to 5 MB.</p>
        <input
          ref={photoInput}
          id="rider-signup-photo"
          name="photo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="user"
          required
          className="block w-full text-sm file:mr-3 file:min-h-10 file:rounded-[var(--radius-md)] file:border-0 file:bg-surface file:px-3 file:font-semibold"
        />
      </div>
      <button type="submit" disabled={pending} className="inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] bg-primary px-5 font-semibold text-primary-fg disabled:cursor-not-allowed disabled:opacity-60">
        {pending ? "Submitting application and photo..." : "Submit application"}
      </button>
      <p className="text-sm text-fg-muted">
        Next, Deliverr will contact you to check your ID, rider&apos;s permit and vehicle papers in person.
      </p>
    </form>
  );
}
