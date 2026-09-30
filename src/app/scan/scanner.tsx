"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;

/**
 * Scan a QuickReach QR code with the phone's camera and open it. Only
 * QuickReach links are opened; anything else is shown, not followed.
 */
export function Scanner() {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"idle" | "starting" | "scanning" | "unsupported" | "denied">("idle");
  const [other, setOther] = useState<string | null>(null);

  useEffect(() => {
    const supported = typeof window !== "undefined" && "BarcodeDetector" in window && Boolean(navigator.mediaDevices?.getUserMedia);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading what this browser can do, once
    if (!supported) setState("unsupported");
  }, []);

  async function start() {
    setState("starting");
    setOther(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    } catch {
      setState("denied");
      return;
    }
    const el = video.current;
    if (!el) return;
    el.srcObject = stream;
    await el.play().catch(() => undefined);
    setState("scanning");
    const Detector = (window as unknown as { BarcodeDetector: DetectorClass }).BarcodeDetector;
    const detector = new Detector({ formats: ["qr_code"] });
    const stop = () => stream.getTracks().forEach((t) => t.stop());
    const tick = async () => {
      if (!el.srcObject) return;
      try {
        const [code] = await detector.detect(el);
        if (code?.rawValue) {
          let target: URL | null = null;
          try {
            target = new URL(code.rawValue, window.location.origin);
          } catch {
            target = null;
          }
          if (target && target.origin === window.location.origin) {
            stop();
            router.push(`${target.pathname}${target.search}` as never);
            return;
          }
          setOther(code.rawValue.slice(0, 200));
        }
      } catch {
        /* keep trying */
      }
      window.setTimeout(tick, 300);
    };
    void tick();
  }

  if (state === "unsupported") {
    return (
      <p className="rounded-[var(--radius-lg)] border border-border bg-bg p-4 text-sm">
        This browser can&apos;t scan codes itself. Open your phone&apos;s camera and point it at the QR code: it shows a link that opens here in QuickReach.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <video ref={video} playsInline muted className={`aspect-square w-full rounded-[var(--radius-lg)] bg-fg object-cover ${state === "scanning" ? "" : "hidden"}`} />
      {state === "scanning" && <p className="text-center text-sm text-fg-muted">Point the camera at the QR code.</p>}
      {state === "denied" && <p className="text-sm text-danger">Allow the camera for QuickReach in your browser settings, then try again.</p>}
      {other && (
        <p className="break-all rounded-[var(--radius-md)] bg-bg p-3 text-sm">
          That isn&apos;t a QuickReach code. It says: {other}
        </p>
      )}
      {(state === "idle" || state === "denied") && (
        <button type="button" onClick={start} className="min-h-12 rounded-[var(--radius-md)] bg-primary px-4 font-bold text-primary-fg">
          Open the camera
        </button>
      )}
      {state === "starting" && <p className="text-center text-sm text-fg-muted">Starting the camera...</p>}
    </div>
  );
}
