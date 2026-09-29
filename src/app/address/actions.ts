"use server";

import type { Route } from "next";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/modules/identity";
import { getActor } from "@/modules/identity/server";
import { saveMyAddress } from "@/modules/orders/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText, formValues } from "../_lib/form-state";

const FIELDS = ["line1", "area", "landmark", "latitude", "longitude", "accuracyM"] as const;

/** Save the customer's home address, then go back to where they came from. */
export async function saveAddressAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const values = formValues(form, FIELDS);
  if (!values.latitude || !values.longitude) return { fieldErrors: { latitude: "Set your location on the map." }, values };
  try {
    await saveMyAddress(
      actor,
      {
        line1: values.line1 ?? "",
        area: values.area || null,
        landmark: values.landmark || null,
        latitude: Number(values.latitude),
        longitude: Number(values.longitude),
        accuracyM: values.accuracyM ? Math.round(Number(values.accuracyM)) : null,
      },
      await currentRequestId(),
    );
  } catch (error) {
    return errorToFormState(error, { operation: "save_address", values });
  }
  redirect(safeNextPath(formText(form, "next"), "/shop") as Route);
}
