"use server";

import { revalidatePath } from "next/cache";
import { riderReviewSchema } from "@/modules/fleet";
import { reviewRider } from "@/modules/fleet/server";
import { getActor, getSession } from "@/modules/identity/server";
import { reviewDecisionSchema } from "@/modules/organizations";
import { reviewBusiness } from "@/modules/organizations/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formChecked, formText, zodFieldErrors } from "../_lib/form-state";
import { sendTextsSoon } from "@/app/_lib/send-texts";

/** Staff actions re-check the session's second factor, not only the page guard. */
async function staffActor() {
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return null;
  const actor = await getActor();
  return actor && actor.platformRoles.length > 0 ? actor : null;
}

export async function reviewBusinessAction(organizationId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const parsed = reviewDecisionSchema.safeParse({ decision: formText(form, "decision"), note: formText(form, "note") });
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
  try {
    await reviewBusiness(actor, organizationId, parsed.data, await currentRequestId());
    sendTextsSoon();
  } catch (error) {
    return errorToFormState(error, { operation: "review_business" });
  }
  revalidatePath("/ops/businesses");
  revalidatePath("/ops");
  return { ok: true, message: parsed.data.decision === "approve" ? "Verified. Their daily limit is removed." : "Blocked. They can no longer request deliveries." };
}

export async function reviewRiderAction(driverId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const parsed = riderReviewSchema.safeParse({
    decision: formText(form, "decision"),
    note: formText(form, "note"),
    checkedInPerson: formChecked(form, "checkedInPerson"),
  });
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
  try {
    await reviewRider(actor, driverId, parsed.data, await currentRequestId());
    sendTextsSoon();
  } catch (error) {
    return errorToFormState(error, { operation: "review_rider" });
  }
  revalidatePath("/ops/riders");
  revalidatePath("/ops");
  return { ok: true, message: parsed.data.decision === "approve" ? "Rider approved." : "Marked as not approved." };
}
