"use server";

import { revalidatePath } from "next/cache";
import { getActor, getSession } from "@/modules/identity/server";
import { opsCancelDelivery, opsReleaseRider, opsUnlockCodes } from "@/modules/logistics/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../_lib/form-state";
import { sendTextsSoon } from "../_lib/send-texts";

async function staffActor() {
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return null;
  const actor = await getActor();
  return actor && actor.platformRoles.length > 0 ? actor : null;
}

const DONE: Record<string, string> = {
  cancel: "Delivery cancelled.",
  release: "Rider removed. The job is open to other riders again.",
  unlock: "Codes unlocked. The rider can try again.",
};

/** One action for the three admin fixes; which one comes from the button pressed. */
export async function opsDeliveryAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const op = formText(form, "op");
  const reference = formText(form, "reference");
  const reason = formText(form, "reason");
  try {
    const rid = await currentRequestId();
    if (op === "cancel") await opsCancelDelivery(actor, reference, reason, rid);
    else if (op === "release") await opsReleaseRider(actor, reference, reason, rid);
    else if (op === "unlock") await opsUnlockCodes(actor, reference, reason, rid);
    else return { error: "Unknown action." };
  } catch (error) {
    return errorToFormState(error, { operation: `ops_delivery_${op}` });
  }
  sendTextsSoon(); // riders, and whoever is waiting on the delivery
  revalidatePath("/ops/deliveries");
  return { ok: true, message: DONE[op] ?? "Done." };
}
