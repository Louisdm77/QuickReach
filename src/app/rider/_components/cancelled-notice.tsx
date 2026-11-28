"use client";

import { useSyncExternalStore } from "react";

const WHO = { business: "the business", sender: "the sender", deliverr: "Deliverr" } as const;
const KEY = "deliverr.rider.cancelled-seen";
const CHANGED = "deliverr-cancelled-seen";

function readSeen(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null; // storage unavailable: show it
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  return () => window.removeEventListener(CHANGED, onChange);
}

/**
 * "Job QD-XXXX was cancelled": shown at the top of the rider page when a job
 * they had accepted is cancelled, until they tap OK (remembered on this phone
 * so the page refreshing doesn't bring it back).
 */
export function CancelledNotice({ reference, by, at }: { reference: string; by: keyof typeof WHO; at: Date }) {
  // On the server nothing is known yet, so it starts hidden and appears in the browser.
  const seen = useSyncExternalStore(subscribe, readSeen, () => reference);
  const hidden = seen === reference;
  if (hidden) return null;
  const time = new Date(at).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
  return (
    <div role="alert" className="flex items-start gap-3 rounded-[var(--radius-lg)] border-2 border-danger bg-danger/10 p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-extrabold text-danger">Job {reference} was cancelled</p>
        <p className="text-sm">
          It was cancelled by {WHO[by]} at {time}. You don&apos;t need to go to the pickup.
        </p>
      </div>
      <button
        type="button"
        className="min-h-11 shrink-0 rounded-[var(--radius-md)] border border-border bg-bg px-4 font-bold"
        onClick={() => {
          try {
            window.sessionStorage.setItem(KEY, reference);
          } catch {
            // fine: it just shows again after a refresh
          }
          window.dispatchEvent(new Event(CHANGED));
        }}
      >
        OK
      </button>
    </div>
  );
}
