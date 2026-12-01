"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { finishRiderPhotoUploadAction, startRiderPhotoUploadAction } from "../document-actions";
import { RiderSelfieCamera } from "./rider-selfie-camera";

export function RiderPhotoUpload({ photoUrl }: { photoUrl: string | null }) {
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
    <div className="flex flex-col gap-2" aria-label="Rider profile photo">
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <RiderSelfieCamera onCapture={(photo) => void upload(photo)} disabled={busy} />
      <p className="text-xs text-fg-muted">{photoUrl ? "Customers see this photo on your public rider profile." : "A camera selfie is required before you can go online."}</p>
      {busy && <p className="text-sm text-fg-muted" role="status">Uploading your selfie...</p>}
    </div>
  );
}
