"use server";

import { revalidatePath } from "next/cache";
import { getActor, getSession } from "@/modules/identity/server";
import { cancelOverdueOrderAsAdmin } from "@/modules/orders/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../../_lib/form-state";

/**
 * Cancel a paid order the shop didn't accept in time and refund the customer in
 * full. The order is found by reference on the server; permissions, the deadline
 * and the refund are all checked there.
 */
export async function cancelOverdueOrderAction(_prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  const actor = session?.assuranceLevel === "aal2" ? await getActor() : null;
  if (!actor || actor.platformRoles.length === 0) return { error: "Your session has expired. Sign in again." };
  const values = { reason: formText(form, "reason") };
  if (values.reason.trim().length < 3) return { fieldErrors: { reason: "Say why you are cancelling this order." }, values };
  try {
    const outcome = await cancelOverdueOrderAsAdmin(actor, formText(form, "reference"), values.reason, await currentRequestId());
    revalidatePath("/ops/orders");
    revalidatePath("/ops/money");
    return outcome === "cancelled"
      ? { ok: true, message: "Cancelled. The full refund was sent to Paystack; follow it in Money." }
      : { ok: true, message: "This order was already cancelled. Its refund is in Money." };
  } catch (error) {
    return errorToFormState(error, { operation: "admin_cancel_overdue_order", values });
  }
}
