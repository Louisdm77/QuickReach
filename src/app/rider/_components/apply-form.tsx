"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { VEHICLE_LABELS, type VehicleType } from "@/modules/fleet";
import type { CityOption } from "@/modules/geo";
import { Alert, Field, SelectField } from "@/ui";
import { finishRiderPhotoUploadAction } from "../document-actions";
import { RiderSelfieCamera } from "./rider-selfie-camera";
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
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string> | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formElement = event.currentTarget;
    const capturedPhoto = photo;
    if (!capturedPhoto) {
      setError("Take a selfie with your camera before submitting.");
      return;
    }
    setError(null);
    setFieldErrors(null);
    setPending(true);
    try {
      if (capturedPhoto.size > 5 * 1024 * 1024) throw new Error("Your selfie must be 5 MB or smaller.");
      const data = new FormData(formElement);
      data.set("photoType", capturedPhoto.type || "image/jpeg");
      data.set("photoSize", String(capturedPhoto.size));
      const result = await applyAsRiderAction(data);
      if (!result.ok) {
        setFieldErrors(result.fieldErrors ?? null);
        throw new Error(result.error);
      }
      const uploaded = await fetch(result.uploadUrl, {
        method: "PUT",
        headers: { "content-type": capturedPhoto.type || "image/jpeg", "x-upsert": "false" },
        body: capturedPhoto,
      });
      if (!uploaded.ok) {
        router.replace("/rider?photoRequired=1");
        router.refresh();
        return;
      }
      const saved = await finishRiderPhotoUploadAction(result.path);
      if (!saved.ok) {
        router.replace("/rider?photoRequired=1");
        router.refresh();
        return;
      }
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
        <p className="font-semibold">Take your rider selfie <span className="text-danger">*</span></p>
        <p className="text-sm text-fg-muted">A live camera selfie is required for your public rider profile. Position your face clearly in the frame.</p>
        <RiderSelfieCamera onCapture={setPhoto} disabled={pending} />
      </div>
      <button type="submit" disabled={pending} className="inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] bg-primary px-5 font-semibold text-primary-fg disabled:cursor-not-allowed disabled:opacity-60">
        {pending ? "Submitting application and selfie..." : "Submit application"}
      </button>
      <p className="text-sm text-fg-muted">
        Next, Deliverr will contact you to check your ID, rider&apos;s permit and vehicle papers in person.
      </p>
    </form>
  );
}
