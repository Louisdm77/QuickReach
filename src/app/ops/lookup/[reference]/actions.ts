"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformStaff } from "@/modules/identity/server";
import { cancelAcceptedOrderAsAdmin } from "@/modules/orders/server";
import { readDeliveryChatForOps } from "@/modules/operations/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../../../_lib/form-state";

export type ChatState = { error?: string; messages?: { at: string; from: string; role: string; body: string }[] };

/** Read a delivery's chat. Needs support access and a reason; recorded. */
export async function readChatAction(reference: string, _prev: ChatState, form: FormData): Promise<ChatState> {
  const { actor } = await requirePlatformStaff(`/ops/lookup/${reference}`);
  const reason = formText(form, "reason").trim();
  if (reason.length < 5) return { error: "Say why you need to read this chat." };
  try {
    const messages = await readDeliveryChatForOps(actor, reference, reason, await currentRequestId());
    return { messages: messages.map((m) => ({ ...m, at: m.at.toISOString() })) };
  } catch (error) {
    return { error: errorToFormState(error, { operation: "read_delivery_chat" }).error ?? "Couldn't open the chat." };
  }
}

/**
 * Staff cancel a paid order the shop accepted but hasn't handed over, and
 * refund the customer in full. Stage, permissions (fresh authenticator code)
 * and the refund are all checked on the server.
 */
export async function cancelAcceptedOrderAction(reference: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requirePlatformStaff(`/ops/lookup/${reference}`);
  const values = { reason: formText(form, "reason") };
  if (values.reason.trim().length < 3) return { fieldErrors: { reason: "Say why you are cancelling this order." }, values };
  try {
    const outcome = await cancelAcceptedOrderAsAdmin(actor, reference, values.reason, await currentRequestId());
    revalidatePath(`/ops/lookup/${reference}`);
    revalidatePath("/ops/orders");
    revalidatePath("/ops/money");
    return outcome === "cancelled"
      ? { ok: true, message: "Cancelled. The shop and customer were told, and the full refund was sent to Paystack; follow it in Money." }
      : { ok: true, message: "This order was already cancelled. Its refund is in Money." };
  } catch (error) {
    return errorToFormState(error, { operation: "admin_cancel_accepted_order", values });
  }
}
