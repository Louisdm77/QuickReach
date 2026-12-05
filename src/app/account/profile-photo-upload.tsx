"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { finishProfilePhotoUploadAction, startProfilePhotoUploadAction } from "./actions";

export function ProfilePhotoUpload({ photoUrl }: { photoUrl: string | null }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Choose a JPG, PNG or WebP photo.");
      return;
    }
    if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
      setError("Your photo must be 5 MB or smaller.");
      return;
    }
    setBusy(true);
    try {
      const start = await startProfilePhotoUploadAction(file.type, file.size);
      if (!start.ok) throw new Error(start.error);
      const response = await fetch(start.uploadUrl, {
        method: "PUT",
        headers: { "content-type": file.type, "x-upsert": "false" },
        body: file,
      });
      if (!response.ok) throw new Error("The photo couldn't be uploaded. Check your internet and try again.");
      const done = await finishProfilePhotoUploadAction(start.path);
      if (!done.ok) throw new Error(done.error);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The photo couldn't be saved. Please try again.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="flex items-center gap-3">
      {photoUrl ? (
        <Image src={photoUrl} alt="Your profile photo" width={64} height={64} unoptimized className="h-16 w-16 rounded-full object-cover" />
      ) : (
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-surface text-xl font-bold text-fg-muted" aria-hidden>+</span>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className="w-fit rounded-[var(--radius-md)] border border-border px-3 py-2 text-sm font-semibold disabled:opacity-50">
          {busy ? "Uploading..." : photoUrl ? "Change profile photo" : "Add profile photo"}
        </button>
        <p className="text-xs text-fg-muted">JPG, PNG or WebP · up to 5 MB</p>
        {error && <p className="text-xs text-danger" role="alert">{error}</p>}
      </div>
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        if (file) void upload(file);
      }} />
    </div>
  );
}
