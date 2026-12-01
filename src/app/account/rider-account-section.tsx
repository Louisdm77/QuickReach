"use client";

import Image from "next/image";
import { useState } from "react";
import { Card } from "@/ui";
import type { FormState } from "../_lib/form-state";
import { DetailsForm } from "./profile-forms";
import { RiderPhotoUpload } from "../rider/_components/rider-photo-upload";

type ProfileAction = (prev: FormState, form: FormData) => Promise<FormState>;

export function RiderAccountSection({
  displayName,
  email,
  photoUrl,
  action,
  fields,
  city,
  vehicle,
  plateNumber,
  status,
}: {
  displayName: string;
  email: string;
  photoUrl: string | null;
  action: ProfileAction;
  fields: { name: string; label: string; value: string; type?: string; hint?: string; autoComplete?: string }[];
  city: string;
  vehicle: string;
  plateNumber: string;
  status: string;
}) {
  const [activeTab, setActiveTab] = useState<"details" | "camera">("details");

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        {photoUrl ? (
          <Image src={photoUrl} alt={displayName + " rider profile selfie"} width={64} height={64} unoptimized className="h-16 w-16 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-surface text-fg-muted" aria-label="No profile selfie yet">
            <span aria-hidden>◎</span>
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate font-display text-xl font-extrabold">{displayName}</p>
          <p className="truncate text-sm text-fg-muted">Rider · {email}</p>
        </div>
      </div>

      <div className="flex w-fit items-center gap-1 rounded-full bg-surface p-1" role="tablist" aria-label="Rider account settings">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "details"}
          onClick={() => setActiveTab("details")}
          className={`rounded-full px-3 py-1.5 text-sm font-semibold transition-colors ${activeTab === "details" ? "bg-bg text-fg shadow-sm" : "text-fg-muted hover:text-fg"}`}
        >
          Edit details
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "camera"}
          onClick={() => setActiveTab("camera")}
          className={`rounded-full px-3 py-1.5 text-sm font-semibold transition-colors ${activeTab === "camera" ? "bg-bg text-fg shadow-sm" : "text-fg-muted hover:text-fg"}`}
        >
          Front camera
        </button>
      </div>

      {activeTab === "details" ? (
        <section role="tabpanel" className="flex flex-col gap-3">
          <h2 className="font-semibold">Your details</h2>
          <DetailsForm action={action} fields={fields} />
        </section>
      ) : (
        <section role="tabpanel" className="flex flex-col gap-2">
          <h2 className="font-semibold">Rider profile selfie</h2>
          <RiderPhotoUpload photoUrl={photoUrl} />
        </section>
      )}

      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <h2 className="font-semibold">Your rider details</h2>
        {[
          ["City", city],
          ["Vehicle", vehicle],
          ["Plate number", plateNumber],
          ["Status", status],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-2 text-sm">
            <span className="text-fg-muted">{label}</span>
            <span className="font-medium">{value}</span>
          </div>
        ))}
        <p className="text-xs text-fg-muted">To change your vehicle, contact Deliverr (it needs checking again).</p>
      </div>
    </Card>
  );
}
