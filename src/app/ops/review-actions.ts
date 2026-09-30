"use server";

import { revalidatePath } from "next/cache";
import { getActor, getSession } from "@/modules/identity/server";
import { setReviewHidden } from "@/modules/reviews/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../_lib/form-state";

/** Hide a review (for example abusive) or show it again. */
export async function reviewVisibilityAction(_prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return { error: "Your session has expired. Sign in again." };
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await setReviewHidden(actor, formText(form, "id"), formText(form, "hide") === "1", await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "review_visibility" });
  }
  revalidatePath("/ops/reviews");
  return { ok: true };
}
