"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformStaff } from "@/modules/identity/server";
import { setAccountStatus, type ManagedAccountStatus } from "@/modules/operations/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../../_lib/form-state";

export async function setAccountStatusAction(userId: string, status: ManagedAccountStatus, _prev: FormState, form: FormData): Promise<FormState> {
  // Require a recent second factor, not merely an AAL2 session. The AAL2
  // claim can remain valid after the 15-minute step-up window has expired.
  const { actor } = await requirePlatformStaff("/ops/people", { requireRecentMfa: true });
  if (status !== "active" && status !== "suspended") return { error: "Invalid account status." };
  try {
    await setAccountStatus(actor, userId, status, formText(form, "reason"), await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "set_account_status" });
  }
  revalidatePath("/ops/people");
  revalidatePath("/ops");
  return { ok: true, message: status === "suspended" ? "Account suspended." : "Account reinstated." };
}
