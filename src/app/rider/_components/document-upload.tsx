"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { finishDocumentUploadAction, startDocumentUploadAction } from "../document-actions";

/** Photos are shrunk on the phone before upload (saves the rider's data). */
async function shrinkImage(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
  return blob && blob.size < file.size ? blob : file;
}

type Status = "missing" | "submitted" | "approved" | "rejected";

const BADGE: Record<Status, [string, string]> = {
  missing: ["Needed", "bg-surface text-fg-muted"],
  submitted: ["Uploaded, being checked", "bg-info/15 text-info"],
  approved: ["✓ Approved", "bg-success/15 text-success"],
  rejected: ["Please upload again", "bg-danger/15 text-danger"],
};

/** One document row: status, and a button to take a photo or pick a file. */
export function DocumentUpload({ kind, label, status, reason, required = true }: { kind: string; label: string; status: Status; reason: string | null; required?: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    setBusy("Preparing...");
    try {
      const body = await shrinkImage(file);
      const type = body.type || file.type;
      const start = await startDocumentUploadAction(kind, type, body.size);
      if (!start.ok) throw new Error(start.error);
      setBusy("Uploading...");
      const res = await fetch(start.uploadUrl, { method: "PUT", headers: { "content-type": type, "x-upsert": "false" }, body });
      if (!res.ok) throw new Error("The upload didn't work. Check your internet and try again.");
      setBusy("Saving...");
      const done = await finishDocumentUploadAction(kind, start.path);
      if (!done.ok) throw new Error(done.error);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload didn't work. Please try again.");
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  const [badge, tone] = status === "missing" && !required ? ["Optional", "bg-surface text-fg-muted"] : BADGE[status];
  const canUpload = status !== "approved";
  return (
    <li className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <span className="font-medium">{label}</span>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{badge}</span>
      </div>
      {status === "rejected" && reason && <p className="text-sm text-danger">{reason}</p>}
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {canUpload && (
        <>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="sr-only"
            id={`doc-${kind}`}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
          <label
            htmlFor={`doc-${kind}`}
            className={`inline-flex min-h-11 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border border-border px-4 text-sm font-semibold ${busy ? "pointer-events-none opacity-60" : "hover:bg-surface"}`}
          >
            {busy ?? (status === "missing" ? "Take photo or choose file" : "Upload a new one")}
          </label>
        </>
      )}
    </li>
  );
}
