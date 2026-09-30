"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/modules/identity/server";
import { rateBusinessRider, rateOrder, rateSendRider } from "@/modules/reviews/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "./form-state";

const stars = (form: FormData, key: string): number | null => {
  const n = Number.parseInt(formText(form, key), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** A customer rates a delivered shop order (the shop and the rider). The order reference is bound on the server. */
export async function rateOrderAction(reference: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = { comment: formText(form, "comment") };
  try {
    await rateOrder(actor, reference, { shopRating: stars(form, "shopRating"), riderRating: stars(form, "riderRating"), comment: values.comment }, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "rate_order", values });
  }
  revalidatePath(`/orders/${reference}`);
  return { ok: true };
}

export async function rateSendAction(reference: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = { comment: formText(form, "comment") };
  try {
    await rateSendRider(actor, reference, { rating: stars(form, "rating"), comment: values.comment }, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "rate_send", values });
  }
  revalidatePath(`/send/${reference}`);
  return { ok: true };
}

export async function rateBusinessRiderAction(organizationId: string, reference: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = { comment: formText(form, "comment") };
  try {
    await rateBusinessRider(actor, organizationId, reference, { rating: stars(form, "rating"), comment: values.comment }, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "rate_business_rider", values });
  }
  return { ok: true };
}
