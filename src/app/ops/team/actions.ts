"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformStaff } from "@/modules/identity/server";
import { addStaffRole, removeStaffRole } from "@/modules/operations/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../../_lib/form-state";

/** Give an existing account an admin role. Needs a fresh authenticator code. */
export async function addStaffRoleAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requirePlatformStaff("/ops/team", { requireRecentMfa: true });
  const values = { email: formText(form, "email"), role: formText(form, "role"), cityId: formText(form, "cityId"), reason: formText(form, "reason") };
  try {
    const result = await addStaffRole(actor, { ...values, cityId: values.cityId || null }, await currentRequestId());
    revalidatePath("/ops/team");
    return {
      ok: true,
      message: result === "restored" ? "Role given back." : "Added. They'll be asked to set up an authenticator app the first time they open Admin.",
    };
  } catch (error) {
    return errorToFormState(error, { operation: "add_staff_role", values });
  }
}

/** Take one admin role away. Needs a fresh authenticator code. */
export async function removeStaffRoleAction(grantId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requirePlatformStaff("/ops/team", { requireRecentMfa: true });
  const values = { reason: formText(form, "reason") };
  try {
    await removeStaffRole(actor, grantId, values.reason, await currentRequestId());
    revalidatePath("/ops/team");
    return { ok: true, message: "Role removed." };
  } catch (error) {
    return errorToFormState(error, { operation: "remove_staff_role", values });
  }
}
