"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformStaff } from "@/modules/identity/server";
import { setAccountStatus, type ManagedAccountStatus } from "@/modules/operations/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../../_lib/form-state";

export async function setAccountStatusAction(userId: string, status: ManagedAccountStatus, _prev: FormState, form: FormData): Promise<FormState> {
  // Re-run the page guard at action time. If the user's aal2 assurance has
  // expired since the page loaded, this redirects them through MFA verification
  // and back to the People page instead of returning an error with no code field.
  const { actor } = await requirePlatformStaff("/ops/people");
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
