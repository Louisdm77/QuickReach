"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/modules/identity/server";
import { requestRiderReassignment } from "@/modules/logistics/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState } from "../_lib/form-state";

export async function requestRiderReassignmentAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor().catch(() => null);
  if (!actor) return { error: "Please sign in again." };
  const reference = String(form.get("reference") ?? "").trim().toUpperCase();
  if (!/^QD-[2-9A-HJKMNP-Z]{7}$/.test(reference)) return { error: "This order reference is invalid." };
  try {
    await requestRiderReassignment(actor, reference, await currentRequestId());
    revalidatePath("/orders/[reference]", "page");
    revalidatePath("/orders");
    return { ok: true, message: "We're finding another rider for your order." };
  } catch (error) {
    return errorToFormState(error, { operation: "customer_request_rider_reassignment" });
  }
}
