"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/modules/identity/server";
import { rateOrder, rateSend } from "@/modules/reviews/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "./form-state";

function stars(form: FormData, key: string): number | null {
  const value = Number(formText(form, key));
  return Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
}

export async function rateOrderAction(reference: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await rateOrder(actor, reference, {
      shopRating: stars(form, "shopRating"),
      riderRating: stars(form, "riderRating"),
      comment: formText(form, "comment") || null,
    }, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "rate_order" });
  }
  revalidatePath(`/orders/${reference}`);
  return { ok: true };
}

export async function rateSendAction(reference: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await rateSend(actor, reference, {
      riderRating: stars(form, "riderRating"),
      comment: formText(form, "comment") || null,
    }, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "rate_send" });
  }
  revalidatePath(`/send/${reference}`);
  return { ok: true };
}
