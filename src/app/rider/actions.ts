"use server";

import type { Route } from "next";
import { redirect } from "next/navigation";
import { riderApplicationSchema } from "@/modules/fleet";
import { applyAsRider } from "@/modules/fleet/server";
import { getSession } from "@/modules/identity/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText, formValues, zodFieldErrors } from "../_lib/form-state";
import { sendTextsSoon } from "@/app/_lib/send-texts";

const FIELDS = ["phone", "cityId", "vehicleType", "plateNumber", "make", "model", "color"] as const;

export async function applyAsRiderAction(_prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };
  const values = formValues(form, FIELDS);
  const parsed = riderApplicationSchema.safeParse(Object.fromEntries(FIELDS.map((k) => [k, formText(form, k)])));
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values };
  try {
    await applyAsRider(session.userId, parsed.data, await currentRequestId());
    sendTextsSoon();
  } catch (error) {
    return errorToFormState(error, { operation: "apply_as_rider", values });
  }
  redirect("/rider?applied=1" as Route);
}
