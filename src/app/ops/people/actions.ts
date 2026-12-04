"use server";

import { revalidatePath } from "next/cache";
import { getActor, getSession } from "@/modules/identity/server";
import { setAccountStatus, type ManagedAccountStatus } from "@/modules/operations/account-status";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../../_lib/form-state";

export async function setAccountStatusAction(userId: string, status: ManagedAccountStatus, _prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return { error: "Your session has expired. Sign in again." };
  const actor = await getActor();
  if (!actor || actor.platformRoles.length === 0) return { error: "Your session has expired. Sign in again." };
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
