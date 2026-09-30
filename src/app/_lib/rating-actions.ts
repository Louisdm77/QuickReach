"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/modules/identity/server";
import { rateOrder } from "@/modules/reviews/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "./form-state";

const stars = (form: FormData, key: string): number | null => {
  const n = Number(formText(form, key));
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};

/** A customer rates the shop and the rider of their delivered order. */
export async function rateOrderAction(reference: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await rateOrder(actor, reference, { shop: stars(form, "shop"), rider: stars(form, "rider"), comment: formText(form, "comment") || null }, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "rate_order" });
  }
  revalidatePath(`/orders/${reference}`);
  return { ok: true };
}
