"use server";

import { redirect } from "next/navigation";
import { riderApplicationSchema } from "@/modules/fleet";
import { applyAsRider, startRiderPhotoUpload } from "@/modules/fleet/server";
import { getSession } from "@/modules/identity/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, formText, formValues, zodFieldErrors } from "../_lib/form-state";

const FIELDS = ["phone", "cityId", "vehicleType", "plateNumber", "make", "model", "color"] as const;

type ApplyResult = { ok: true; uploadUrl: string; path: string } | { ok: false; error: string; fieldErrors?: Record<string, string>; values?: Record<string, string> };

export async function applyAsRiderAction(form: FormData): Promise<ApplyResult> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Please sign in again." };
  const values = formValues(form, FIELDS);
  const parsed = riderApplicationSchema.safeParse(Object.fromEntries(FIELDS.map((key) => [key, formText(form, key)])));
  if (!parsed.success) return { ok: false, error: "Check the highlighted details.", fieldErrors: zodFieldErrors(parsed.error), values };

  const photoType = formText(form, "photoType");
  const photoSize = Number(formText(form, "photoSize"));
  if (!photoType || !Number.isFinite(photoSize) || photoSize <= 0 || photoSize > 5 * 1024 * 1024) {
    return { ok: false, error: "Choose a clear face photo (5 MB maximum) before submitting." };
  }

  let applicationCreated = false;
  try {
    await applyAsRider(session.userId, parsed.data, await currentRequestId());
    applicationCreated = true;
    const upload = await startRiderPhotoUpload(session.userId, photoType, photoSize);
    return { ok: true, ...upload };
  } catch (error) {
    if (applicationCreated) redirect("/rider?photoRequired=1");
    return { ok: false, error: errorToFormState(error, { operation: "apply_as_rider", values }).error ?? "We couldn't submit your application. Please try again.", values };
  }
}
