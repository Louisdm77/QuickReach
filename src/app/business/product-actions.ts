"use server";

import { revalidatePath } from "next/cache";
import { productSchema } from "@/modules/catalog";
import { archiveProduct, finishProductImageUpload, saveProduct, saveShopHours, setGiftNotesEnabled, setProductSoldOut, startProductImageUpload } from "@/modules/catalog/server";
import { getActor } from "@/modules/identity/server";
import { isAppError } from "@/platform/errors";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formChecked, formText, formValues, zodFieldErrors } from "../_lib/form-state";
import { uploadLimitMessage } from "../_lib/upload-limit";

const FIELDS = ["name", "description", "price", "sizeClass", "options"] as const;

/** Add or edit a product. The business and product ids are bound on the server. */
export async function saveProductAction(organizationId: string, slug: string, productId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = formValues(form, FIELDS);
  const parsed = productSchema.safeParse({ ...values, price: (values.price ?? "").replaceAll(",", ""), active: formChecked(form, "active") });
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values };
  try {
    await saveProduct(actor, organizationId, productId, parsed.data, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "save_product", values });
  }
  revalidatePath(`/business/${slug}/products`);
  return { ok: true, message: productId ? "Saved." : `"${parsed.data.name}" added.` };
}

export async function archiveProductAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await archiveProduct(actor, organizationId, formText(form, "productId"), await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "archive_product" });
  }
  revalidatePath(`/business/${slug}/products`);
  return { ok: true, message: "Removed." };
}

/** "Sold out" / "Back in stock" on a product. */
export async function setSoldOutAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await setProductSoldOut(actor, organizationId, formText(form, "productId"), formText(form, "soldOut") === "1", await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "set_sold_out" });
  }
  revalidatePath(`/business/${slug}/products`);
  return { ok: true };
}

/** Opening hours: the ticked days, each open from "opens" to "closes". */
export async function saveHoursAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const opens = formText(form, "opens");
  const closes = formText(form, "closes");
  const hours = [0, 1, 2, 3, 4, 5, 6].filter((d) => form.get(`day${d}`) === "on").map((weekday) => ({ weekday, opens, closes }));
  try {
    await saveShopHours(actor, organizationId, hours, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "save_hours" });
  }
  revalidatePath(`/business/${slug}`, "layout");
  return { ok: true, message: "Opening hours saved." };
}

/** Let customers know this shop can print and attach a message to gift orders. */
export async function setGiftNotesAction(organizationId: string, slug: string, branchId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const enabled = formText(form, "enabled") === "1";
  try {
    await setGiftNotesEnabled(actor, organizationId, branchId, enabled, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "set_gift_notes" });
  }
  revalidatePath(`/business/${slug}/products`);
  revalidatePath(`/shop/${slug}`);
  return { ok: true, message: enabled ? "Printed gift notes are now available." : "Printed gift notes are turned off." };
}

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

export async function startProductPhotoAction(organizationId: string, productId: string, mimeType: string, size: number): Promise<Result<{ uploadUrl: string; path: string }>> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: "Please sign in again." };
  const limited = await uploadLimitMessage(actor.userId);
  if (limited) return { ok: false, error: limited };
  try {
    return { ok: true, ...(await startProductImageUpload(actor, organizationId, productId, String(mimeType), Number(size))) };
  } catch (error) {
    return { ok: false, error: isAppError(error) ? error.publicMessage : "The upload didn't work. Please try again." };
  }
}

export async function finishProductPhotoAction(organizationId: string, slug: string, productId: string, path: string): Promise<Result<object>> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: "Please sign in again." };
  try {
    await finishProductImageUpload(actor, organizationId, productId, String(path), await currentRequestId());
  } catch (error) {
    return { ok: false, error: isAppError(error) ? error.publicMessage : "The upload didn't work. Please try again." };
  }
  revalidatePath(`/business/${slug}/products`);
  return { ok: true };
}
