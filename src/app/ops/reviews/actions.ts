"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformStaff } from "@/modules/identity/server";
import { setReviewHidden } from "@/modules/reviews/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../../_lib/form-state";

/** Hide or restore one review, with a reason. */
export async function setReviewHiddenAction(reviewId: string, hidden: boolean, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requirePlatformStaff("/ops/reviews");
  const values = { reason: formText(form, "reason") };
  try {
    await setReviewHidden(actor, reviewId, hidden, await currentRequestId(), values.reason);
    revalidatePath("/ops/reviews");
    return { ok: true, message: hidden ? "Hidden. It no longer shows or counts in the rating." : "Restored." };
  } catch (error) {
    return errorToFormState(error, { operation: hidden ? "hide_review" : "restore_review", values });
  }
}
