"use server";

import { revalidatePath } from "next/cache";
import { updateMyRiderPhone } from "@/modules/fleet/server";
import { finishMyProfilePhotoUpload, getAccountRole, getActor, getSession, startMyProfilePhotoUpload, updateMyProfile } from "@/modules/identity/server";
import { updateBusinessDetails } from "@/modules/organizations/server";
import { db } from "@/platform/db";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formValues } from "../_lib/form-state";
import { uploadLimitMessage } from "../_lib/upload-limit";

/** Your name and phone number. A rider's phone is also the one businesses and customers call. */
export async function updateProfileAction(_prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };
  const values = formValues(form, ["displayName", "phone"]);
  try {
    const rid = await currentRequestId();
    const { phone } = await updateMyProfile(session.userId, { displayName: values.displayName ?? "", phone: values.phone ?? "" }, rid);
    if (phone && (await getAccountRole(db(), session.userId)) === "rider") await updateMyRiderPhone(session.userId, phone, rid);
  } catch (error) {
    return errorToFormState(error, { operation: "update_profile", values });
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Saved.", values };
}

/** The business name and phone number (owners only; the service checks). */
export async function updateBusinessAction(organizationId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = formValues(form, ["name", "phone"]);
  try {
    await updateBusinessDetails(actor, organizationId, { name: values.name ?? "", phone: values.phone ?? "" }, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "update_business", values });
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Saved.", values };
}


export async function startProfilePhotoUploadAction(mimeType: string, size: number) {
  const session = await getSession();
  if (!session) return { ok: false as const, error: "Please sign in again." };
  const limited = await uploadLimitMessage(session.userId);
  if (limited) return { ok: false as const, error: limited };
  try {
    return { ok: true as const, ...(await startMyProfilePhotoUpload(session.userId, mimeType, size)) };
  } catch (error) {
    return { ok: false as const, error: errorToFormState(error, { operation: "profile_photo_upload" }).error ?? "We couldn't prepare the photo upload." };
  }
}

export async function finishProfilePhotoUploadAction(path: string) {
  const session = await getSession();
  if (!session) return { ok: false as const, error: "Please sign in again." };
  try {
    await finishMyProfilePhotoUpload(session.userId, path, await currentRequestId());
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, error: errorToFormState(error, { operation: "profile_photo_finish" }).error ?? "We couldn't save your profile photo." };
  }
}
