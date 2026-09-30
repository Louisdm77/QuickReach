"use client";

import { useState } from "react";

/** Your profile link and QR code, with Share, Copy and Download. */
export function ShareProfile({ url, qr, name, what }: { url: string; qr: string; name: string; what: string }) {
  const [note, setNote] = useState<string | null>(null);
  async function share() {
    const text = `${what} on QuickReach`;
    try {
      if (navigator.share) {
        await navigator.share({ title: text, text, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setNote("Link copied.");
    } catch {
      /* the person closed the share sheet */
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNote("Link copied.");
    } catch {
      setNote("Couldn't copy. Press and hold the link to copy it.");
    }
  }
  return (
    <div className="flex flex-col items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- a generated QR code */}
      <img src={qr} alt={`QR code for ${name}'s QuickReach profile`} className="h-52 w-52 rounded-[var(--radius-md)] border border-border bg-white p-2" />
      <p className="break-all text-center text-sm font-bold text-primary">{url}</p>
      <div className="grid w-full grid-cols-3 gap-2">
        <button type="button" onClick={share} className="min-h-11 rounded-[var(--radius-md)] bg-primary px-3 text-sm font-bold text-primary-fg">
          Share
        </button>
        <button type="button" onClick={copy} className="min-h-11 rounded-[var(--radius-md)] border-2 border-border px-3 text-sm font-bold">
          Copy
        </button>
        <a href={qr} download={`QuickReach-${name.replace(/[^A-Za-z0-9]+/g, "-")}-QR.svg`} className="flex min-h-11 items-center justify-center rounded-[var(--radius-md)] border-2 border-border px-3 text-sm font-bold">
          Save QR
        </a>
      </div>
      {note && (
        <p className="text-sm text-fg-muted" role="status">
          {note}
        </p>
      )}
    </div>
  );
}
