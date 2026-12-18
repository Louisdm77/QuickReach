"use server";

import { revalidatePath } from "next/cache";
import { setRiderPaused } from "@/modules/fleet/server";
import { requirePlatformStaff } from "@/modules/identity/server";
import { setBusinessPaused } from "@/modules/organizations/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../_lib/form-state";

/** Pause or resume a rider. Needs a fresh authenticator code. */
export async function setRiderPausedAction(driverId: string, paused: boolean, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requirePlatformStaff("/ops/riders", { requireRecentMfa: true });
  const values = { reason: formText(form, "reason") };
  try {
    await setRiderPaused(actor, driverId, paused, values.reason, await currentRequestId());
    revalidatePath("/ops/riders");
    return { ok: true, message: paused ? "Rider paused. They're offline and won't get new jobs." : "Rider active again." };
  } catch (error) {
    return errorToFormState(error, { operation: paused ? "pause_rider" : "resume_rider", values });
  }
}

/** Pause or resume a business. */
export async function setBusinessPausedAction(organizationId: string, paused: boolean, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requirePlatformStaff("/ops/businesses", { requireRecentMfa: true });
  const values = { reason: formText(form, "reason") };
  try {
    await setBusinessPaused(actor, organizationId, paused, values.reason, await currentRequestId());
    revalidatePath("/ops/businesses");
    return { ok: true, message: paused ? "Business paused. Customers can't see it now." : "Business live again." };
  } catch (error) {
    return errorToFormState(error, { operation: paused ? "pause_business" : "resume_business", values });
  }
}
