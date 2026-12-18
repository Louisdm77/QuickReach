"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/modules/identity/server";
import { requestRiderReassignment } from "@/modules/logistics/server";
import { cancelMyOrder, markMyPickupCollected, requestMyOrderCancellation } from "@/modules/orders/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../_lib/form-state";
import { sendTextsSoon } from "../_lib/send-texts";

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

/** The customer confirms they have physically collected their store-pickup order. */
export async function confirmMyPickupCollectedAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor().catch(() => null);
  if (!actor) return { error: "Please sign in again." };
  const reference = formText(form, "reference");
  try {
    await markMyPickupCollected(actor, reference, await currentRequestId());
    sendTextsSoon();
    revalidatePath(`/orders/${reference}`);
    revalidatePath("/orders");
    return { ok: true, message: "Collection confirmed. Your order is complete." };
  } catch (error) {
    return errorToFormState(error, { operation: "customer_confirm_pickup" });
  }
}
/** Customers can cancel an order until the business accepts it. */
export async function cancelMyOrderAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor().catch(() => null);
  if (!actor) return { error: "Please sign in again." };
  const reference = formText(form, "reference");
  try {
    await cancelMyOrder(actor, reference, await currentRequestId());
    sendTextsSoon();
    revalidatePath(`/orders/${reference}`);
    revalidatePath("/orders");
    return { ok: true, message: "Your order has been cancelled. Any confirmed payment is being refunded." };
  } catch (error) {
    return errorToFormState(error, { operation: "customer_cancel_order" });
  }
}

/** Ask the assigned branch to cancel after it has accepted the order. */
export async function requestMyOrderCancellationAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor().catch(() => null);
  if (!actor) return { error: "Please sign in again." };
  const reference = formText(form, "reference");
  const reason = formText(form, "reason");
  try {
    await requestMyOrderCancellation(actor, reference, reason, await currentRequestId());
    sendTextsSoon();
    revalidatePath(`/orders/${reference}`);
    revalidatePath("/orders");
    return { ok: true, message: "Your request has been sent to the business branch." };
  } catch (error) {
    return errorToFormState(error, { operation: "customer_request_order_cancellation", values: { reason } });
  }
}
