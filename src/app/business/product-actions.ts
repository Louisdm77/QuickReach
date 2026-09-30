"use server";

import { revalidatePath } from "next/cache";
import { productSchema } from "@/modules/catalog";
import { archiveProduct, finishProductImageUpload, saveProduct, saveShopHours, setShopOpen, startProductImageUpload } from "@/modules/catalog/server";
import { getActor } from "@/modules/identity/server";
import { isAppError } from "@/platform/errors";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formChecked, formText, formValues, zodFieldErrors } from "../_lib/form-state";

const FIELDS = ["name", "description", "price", "sizeClass", "options"] as const;

/** Add or edit a product. The business and product ids are bound on the server. */
export async function saveProductAction(organizationId: string, slug: string, productId: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = formValues(form, FIELDS);
  const parsed = productSchema.safeParse({
    ...values,
    price: (values.price ?? "").replaceAll(",", ""),
    active: formChecked(form, "active"),
    soldOut: formChecked(form, "soldOut"),
  });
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

export async function setShopOpenAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  try {
    await setShopOpen(actor, organizationId, formText(form, "open") === "1", await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "set_shop_open" });
  }
  revalidatePath(`/business/${slug}`, "layout");
  return { ok: true };
}

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

export async function startProductPhotoAction(organizationId: string, productId: string, mimeType: string, size: number): Promise<Result<{ uploadUrl: string; path: string }>> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: "Please sign in again." };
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

/** Opening hours: for each day, open or closed and the times. */
export async function saveShopHoursAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const setHours = formText(form, "setHours") === "1";
  const hours = setHours
    ? [0, 1, 2, 3, 4, 5, 6]
        .filter((d) => formChecked(form, `open${d}`))
        .map((d) => ({ weekday: d, opens: formText(form, `opens${d}`), closes: formText(form, `closes${d}`) }))
    : [];
  if (setHours && hours.length === 0) return { error: "Tick at least one day you're open, or choose \"Open whenever my shop is on\"." };
  try {
    await saveShopHours(actor, organizationId, hours, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "save_shop_hours" });
  }
  revalidatePath(`/business/${slug}/products`);
  return { ok: true, message: "Opening hours saved." };
}
