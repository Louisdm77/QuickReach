"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/modules/identity/server";
import { acceptOrder, markOrderReady, markPickupCollected, newShopOrders, rejectOrder, decideOrderCancellationRequest } from "@/modules/orders/server";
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


/** The customer has collected a pickup order from the branch. */
export async function pickupCollectedAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await markPickupCollected(actor, organizationId, formText(form, "reference"), await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "pickup_collected" });
  }
  sendTextsSoon();
  revalidatePath(`/business/${slug}/orders`);
  revalidatePath(`/business/${slug}`);
  revalidatePath("/orders", "layout");
  return { ok: true };
}

/**
 * The quick check the business pages make every 20 seconds: new orders
 * waiting to be accepted. Never throws (a failed check just waits for the next).
 */
export async function checkNewOrdersAction(organizationId: string): Promise<{ count: number; newest: string | null; newestAt: string | null } | null> {
  try {
    const actor = await getActor();
    if (!actor) return null;
    return await newShopOrders(actor, String(organizationId));
  } catch {
    return null;
  }
}

/** The assigned branch decides whether to approve a customer's cancellation request. */
export async function decideOrderCancellationRequestAction(organizationId: string, slug: string, cancellationRequestId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const decision = formText(form, "decision");
  const reason = formText(form, "reason");
  if (decision !== "approve" && decision !== "decline") return { error: "Choose approve or decline." };
  try {
    await decideOrderCancellationRequest(actor, organizationId, cancellationRequestId, decision, reason, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "decide_order_cancellation", values: { reason } });
  }
  sendTextsSoon();
  revalidatePath(`/business/${slug}/orders`);
  revalidatePath("/orders", "layout");
  return { ok: true, message: decision === "approve" ? "Order cancelled and refund requested." : "Cancellation request declined. The customer has been notified." };
}
