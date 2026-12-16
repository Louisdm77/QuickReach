"use client";

import Image from "next/image";
import { useState } from "react";
import type { FormState } from "../_lib/form-state";
import { DetailsForm } from "./profile-forms";
import { RiderPhotoUpload } from "../rider/_components/rider-photo-upload";

type ProfileAction = (prev: FormState, form: FormData) => Promise<FormState>;
type Field = { name: string; label: string; value: string; type?: string; hint?: string; autoComplete?: string };

export function RiderAccountCard({
  name,
  email,
  photoUrl,
  fields,
  updateAction,
  city,
  vehicle,
  plateNumber,
  status,
}: {
  name: string;
  email: string;
  photoUrl: string | null;
  fields: Field[];
  updateAction: ProfileAction;
  city: string;
  vehicle: string;
  plateNumber: string;
  status: string;
}) {
  const [editing, setEditing] = useState(false);

  return (
    <section className="flex flex-col gap-4 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
      <div className="flex items-center gap-3">
        {photoUrl ? (
          <Image src={photoUrl} alt={name + " rider profile selfie"} width={64} height={64} unoptimized className="h-16 w-16 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-surface text-fg-muted" aria-label="No profile selfie yet">
            <svg viewBox="0 0 24 24" className="h-7 w-7 fill-none stroke-current" strokeWidth="1.8" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 8.5h3l1.5-2h7l1.5 2h3A1.5 1.5 0 0 1 21.5 10v8A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18v-8A1.5 1.5 0 0 1 4 8.5Z" />
              <circle cx="12" cy="13.5" r="3.5" />
            </svg>
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate font-display text-xl font-extrabold">{name}</p>
          <p className="truncate text-sm text-fg-muted">Rider · {email}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setEditing((value) => !value)} aria-expanded={editing} className="inline-flex min-h-9 items-center rounded-full border border-border bg-surface px-3 text-sm font-semibold hover:bg-accent-soft">
          {editing ? "Close details" : "Edit details"}
        </button>
        <RiderPhotoUpload photoUrl={photoUrl} compact />
      </div>

      {editing && (
        <div className="border-t border-border pt-3">
          <DetailsForm action={updateAction} fields={fields} />
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <h2 className="font-semibold">Rider details</h2>
        <Row label="City" value={city} />
        <Row label="Vehicle" value={vehicle} />
        <Row label="Plate number" value={plateNumber} />
        <Row label="Status" value={status} />
        <p className="text-xs text-fg-muted">To change your vehicle, contact Dehlivar (it needs checking again).</p>
      </div>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 text-sm">
      <span className="text-fg-muted">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}
