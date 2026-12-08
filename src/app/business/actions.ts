"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { branchSchema, locationSchema, registerBusinessSchema } from "@/modules/organizations";
import { getActor, getSession } from "@/modules/identity/server";
import { addBranch, addBusinessStaff, registerBusiness, removeBusinessStaff, setBusinessStaffWithdrawalPermission, updateBranchLocation } from "@/modules/organizations/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formChecked, formText, formValues, zodFieldErrors } from "../_lib/form-state";

const BRANCH_FIELDS = ["branchName", "cityId", "line1", "area", "landmark", "phone"] as const;
const BUSINESS_FIELDS = ["businessName", "vendorType", ...BRANCH_FIELDS] as const;

function branchInput(form: FormData) {
  return {
    branchName: formText(form, "branchName"),
    cityId: formText(form, "cityId"),
    line1: formText(form, "line1"),
    area: formText(form, "area"),
    landmark: formText(form, "landmark"),
    phone: formText(form, "phone"),
    latitude: formText(form, "latitude") || undefined,
    longitude: formText(form, "longitude") || undefined,
    accuracyM: formText(form, "accuracyM") || null,
  };
}

export async function registerBusinessAction(_prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };
  const values = { ...formValues(form, BUSINESS_FIELDS), sellsOnMarketplace: String(formChecked(form, "sellsOnMarketplace")), usesLogistics: String(formChecked(form, "usesLogistics")) };

  const parsed = registerBusinessSchema.safeParse({
    businessName: formText(form, "businessName"),
    vendorType: formText(form, "vendorType"),
    sellsOnMarketplace: formChecked(form, "sellsOnMarketplace"),
    usesLogistics: formChecked(form, "usesLogistics"),
    ...branchInput(form),
  });
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values };

  let slug: string;
  try {
    ({ slug } = await registerBusiness(session.userId, parsed.data, await currentRequestId()));
  } catch (error) {
    return errorToFormState(error, { operation: "register_business", values });
  }
  redirect(`/business/${slug}?registered=1` as Route);
}

export async function addBranchAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = formValues(form, BRANCH_FIELDS);
  const parsed = branchSchema.safeParse(branchInput(form));
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values };
  try {
    await addBranch(actor, organizationId, parsed.data, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "add_branch", values });
  }
  revalidatePath(`/business/${slug}`, "layout");
  return { ok: true, message: `Branch "${parsed.data.branchName}" added.` };
}


export async function addBusinessStaffAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = { email: formText(form, "email"), role: formText(form, "role"), branchId: formText(form, "branchId") };
  if (!["manager", "branch_manager", "staff"].includes(values.role)) return { error: "Choose a valid team role.", values };
  if (values.role !== "manager" && !values.branchId) return { error: "Choose a branch for this team member.", values };
  try {
    await addBusinessStaff(actor, organizationId, {
      email: values.email,
      role: values.role as "manager" | "branch_manager" | "staff",
      branchId: values.branchId || undefined,
    }, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "add_business_staff", values });
  }
  revalidatePath(`/business/${slug}/team`);
  revalidatePath(`/business/${slug}`, "layout");
  return { ok: true, message: values.role === "manager" ? "Business manager added with access to all branches." : "Team member added to the selected branch." };
}

export async function setStaffWithdrawalPermissionAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const memberId = formText(form, "memberId");
  const allowed = formText(form, "allowed") === "true";
  if (!memberId) return { error: "Select a staff member." };
  try {
    await setBusinessStaffWithdrawalPermission(actor, organizationId, memberId, allowed, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "set_staff_withdrawal_permission" });
  }
  revalidatePath(`/business/${slug}/team`);
  return { ok: true, message: allowed ? "Withdrawal access granted." : "Withdrawal access revoked." };
}

export async function removeBusinessStaffAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const memberId = formText(form, "memberId");
  if (!memberId) return { error: "Select a staff member." };
  try {
    await removeBusinessStaff(actor, organizationId, memberId, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "remove_business_staff" });
  }
  revalidatePath(`/business/${slug}/team`);
  revalidatePath(`/business/${slug}`, "layout");
  return { ok: true, message: "Staff access has been revoked." };
}

/** Move a branch's map pin. The branch id comes from the form; the service checks it belongs to this business. */
export async function moveBranchPinAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const parsed = locationSchema.safeParse({
    latitude: formText(form, "latitude") || undefined,
    longitude: formText(form, "longitude") || undefined,
    accuracyM: formText(form, "accuracyM") || null,
  });
  if (!parsed.success) return { fieldErrors: { latitude: "Set the location on the map first." } };
  try {
    await updateBranchLocation(actor, organizationId, formText(form, "branchId"), parsed.data, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "move_branch_pin" });
  }
  revalidatePath(`/business/${slug}`, "layout");
  return { ok: true, message: "Branch pin updated." };
}
