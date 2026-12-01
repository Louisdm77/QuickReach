"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { finishRiderPhotoUploadAction, startRiderPhotoUploadAction } from "../document-actions";
import { RiderSelfieCamera } from "./rider-selfie-camera";

export function RiderPhotoUpload({ photoUrl, showPhoto = true, compact = false }: { photoUrl: string | null; showPhoto?: boolean; compact?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(photo: Blob) {
    setError(null);
    setBusy(true);
    try {
      if (photo.size > 5 * 1024 * 1024) throw new Error("Your selfie must be 5 MB or smaller.");
      const start = await startRiderPhotoUploadAction("image/jpeg", photo.size);
      if (!start.ok) throw new Error(start.error);
      const response = await fetch(start.uploadUrl, {
        method: "PUT",
        headers: { "content-type": "image/jpeg", "x-upsert": "false" },
        body: photo,
      });
      if (!response.ok) throw new Error("The selfie couldn't be uploaded. Check your internet and try again.");
      const done = await finishRiderPhotoUploadAction(start.path);
      if (!done.ok) throw new Error(done.error);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The selfie couldn't be uploaded. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={compact ? "flex flex-col gap-2" : "flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4"} aria-label="Rider profile photo">
      {showPhoto && (
        <div className="flex items-center gap-3">
          {photoUrl ? (
            <Image src={photoUrl} alt="Your rider profile selfie" width={72} height={72} unoptimized className="h-18 w-18 rounded-full object-cover" />
          ) : (
            <span className="flex h-18 w-18 items-center justify-center rounded-full bg-surface text-2xl" aria-hidden>📷</span>
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-semibold">{photoUrl ? "Your rider profile selfie" : "Selfie required"}</p>
            <p className="text-sm text-fg-muted">Customers see this photo on your public rider profile. Take a fresh selfie with your camera.</p>
          </div>
        </div>
      )}
      {compact && <p className="text-xs text-fg-muted">Customers see this photo on your public rider profile.</p>}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <RiderSelfieCamera onCapture={(photo) => void upload(photo)} disabled={busy} />
      {busy && <p className="text-sm text-fg-muted" role="status">Uploading your selfie...</p>}
    </section>
  );
}
