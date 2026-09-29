"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/modules/identity/server";
import { acceptOrder, markOrderReady, rejectOrder } from "@/modules/orders/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../_lib/form-state";
import { sendTextsSoon } from "../_lib/send-texts";

/** The business takes the order and says how long it needs. Ids are bound on the server. */
export async function acceptOrderAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await acceptOrder(actor, organizationId, formText(form, "reference"), Number(formText(form, "prepMinutes")), await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "accept_order" });
  }
  sendTextsSoon(); // tells the customer
  revalidatePath(`/business/${slug}/orders`);
  return { ok: true };
}

/** The business can't do it: the customer is refunded in full. */
export async function rejectOrderAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = { reason: formText(form, "reason") };
  try {
    await rejectOrder(actor, organizationId, formText(form, "reference"), values.reason, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "reject_order", values });
  }
  sendTextsSoon(); // tells the customer
  revalidatePath(`/business/${slug}/orders`);
  return { ok: true };
}

/** Packed and ready: a rider is sent. */
export async function orderReadyAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await markOrderReady(actor, organizationId, formText(form, "reference"), await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "order_ready" });
  }
  sendTextsSoon(); // riders nearby and the customer
  revalidatePath(`/business/${slug}/orders`);
  revalidatePath(`/business/${slug}`);
  return { ok: true };
}
