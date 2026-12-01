"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { finishRiderPhotoUploadAction, startRiderPhotoUploadAction } from "../document-actions";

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

export function RiderPhotoUpload({ photoUrl }: { photoUrl: string | null }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    setBusy(true);
    try {
      const photo = await preparePhoto(file);
      if (photo.size > 5 * 1024 * 1024) throw new Error("Your photo must be 5 MB or smaller.");
      const start = await startRiderPhotoUploadAction(photo.type || "image/jpeg", photo.size);
      if (!start.ok) throw new Error(start.error);
      const response = await fetch(start.uploadUrl, {
        method: "PUT",
        headers: { "content-type": photo.type || "image/jpeg", "x-upsert": "false" },
        body: photo,
      });
      if (!response.ok) throw new Error("The photo couldn't be uploaded. Check your internet and try again.");
      const done = await finishRiderPhotoUploadAction(start.path);
      if (!done.ok) throw new Error(done.error);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The photo couldn't be uploaded. Please try again.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4" aria-label="Rider profile photo">
      <div className="flex items-center gap-3">
        {photoUrl ? (
          <Image src={photoUrl} alt="Your rider profile" width={72} height={72} unoptimized className="h-18 w-18 rounded-full object-cover" />
        ) : (
          <span className="flex h-18 w-18 items-center justify-center rounded-full bg-surface text-2xl" aria-hidden>📷</span>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-semibold">{photoUrl ? "Your profile photo" : "Profile photo required"}</p>
          <p className="text-sm text-fg-muted">Use a clear, recent photo of your face. Customers will see it on your rider profile.</p>
        </div>
      </div>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="user"
        className="sr-only"
        id="rider-profile-photo"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
        }}
      />
      <label
        htmlFor="rider-profile-photo"
        className={`inline-flex min-h-11 cursor-pointer items-center justify-center rounded-[var(--radius-md)] bg-primary px-4 text-sm font-semibold text-primary-fg ${busy ? "pointer-events-none opacity-60" : "hover:opacity-90"}`}
      >
        {busy ? "Uploading photo..." : photoUrl ? "Change photo" : "Take or upload photo"}
      </label>
    </section>
  );
}
