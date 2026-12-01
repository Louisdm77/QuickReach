"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

export function RiderSelfieCamera({
  onCapture,
  disabled = false,
  compact = false,
}: {
  onCapture: (photo: Blob) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function stopCamera() {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setCameraOpen(false);
  }

  useEffect(() => {
    if (cameraOpen && stream.current && video.current) {
      video.current.srcObject = stream.current;
      void video.current.play().catch(() => setError("The camera couldn't start. Please try again."));
    }
  }, [cameraOpen]);

  useEffect(() => {
    return () => {
      stream.current?.getTracks().forEach((track) => track.stop());
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function openCamera() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("This browser cannot open a camera. Please use a modern browser with camera permission enabled.");
      return;
    }
    try {
      stopCamera();
      const active = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "user" }, width: { ideal: 1280 }, height: { ideal: 1280 } },
      });
      stream.current = active;
      setCameraOpen(true);
    } catch {
      setError("Camera access was blocked or unavailable. Allow camera access in your browser settings and try again.");
    }
  }

  function capture() {
    const element = video.current;
    if (!element || !element.videoWidth || !element.videoHeight) {
      setError("The camera isn't ready yet. Please wait a moment and try again.");
      return;
    }
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1200 / Math.max(element.videoWidth, element.videoHeight));
    canvas.width = Math.round(element.videoWidth * scale);
    canvas.height = Math.round(element.videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) {
      setError("We couldn't capture the selfie. Please try again.");
      return;
    }
    context.drawImage(element, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        setError("We couldn't capture the selfie. Please try again.");
        return;
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(blob));
      setError(null);
      stopCamera();
      onCapture(blob);
    }, "image/jpeg", 0.86);
  }

  function retake() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    void openCamera();
  }

  return (
    <div className="flex flex-col gap-3">
      {previewUrl ? (
        <div className="flex items-center gap-3">
          <Image src={previewUrl} alt="Captured selfie preview" width={80} height={80} unoptimized className="h-20 w-20 rounded-full border border-border object-cover" />
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold">Selfie captured</p>
            <button type="button" disabled={disabled} onClick={retake} className="text-left text-sm font-semibold text-primary underline disabled:opacity-50">
              Retake selfie
            </button>
          </div>
        </div>
      ) : (
        <>
          {cameraOpen ? (
            <div className="flex flex-col gap-2">
              <video ref={video} autoPlay muted playsInline className="aspect-square w-full max-w-sm rounded-[var(--radius-lg)] bg-black object-cover" />
              <button type="button" disabled={disabled} onClick={capture} className={`inline-flex items-center justify-center rounded-full px-3 text-sm font-semibold disabled:opacity-60 ${compact ? "min-h-9 border border-border bg-surface text-fg hover:bg-accent-soft" : "min-h-12 rounded-[var(--radius-md)] bg-primary px-5 text-primary-fg"}`}>
                Capture selfie
              </button>
            </div>
          ) : (
            <button type="button" disabled={disabled} onClick={() => void openCamera()} className={`inline-flex items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold disabled:opacity-60 ${compact ? "min-h-9 border border-border bg-surface text-fg hover:bg-accent-soft" : "min-h-12 rounded-[var(--radius-md)] bg-primary px-5 text-primary-fg"}`}>
              <span aria-hidden>◎</span> Open front camera
            </button>
          )}
        </>
      )}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <p className="text-xs text-fg-muted">Camera selfie only. Gallery and file uploads are not accepted.</p>
    </div>
  );
}
