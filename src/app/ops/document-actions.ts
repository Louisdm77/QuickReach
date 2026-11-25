"use server";

import { revalidatePath } from "next/cache";
import { documentViewUrl, reviewDocument } from "@/modules/fleet/server";
import { getActor, getSession } from "@/modules/identity/server";
import { isAppError } from "@/platform/errors";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../_lib/form-state";
import { sendTextsSoon } from "@/app/_lib/send-texts";

async function staffActor() {
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return null;
  const actor = await getActor();
  return actor && actor.platformRoles.length > 0 ? actor : null;
}

/** A 5-minute link to look at one document. */
export async function viewDocumentAction(documentId: string): Promise<{ url: string } | { error: string }> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  try {
    return { url: await documentViewUrl(actor, String(documentId), await currentRequestId()) };
  } catch (error) {
    return { error: isAppError(error) ? error.publicMessage : "Couldn't open that document." };
  }
}

export async function reviewDocumentAction(documentId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const decision = formText(form, "decision") === "approve" ? "approve" : "reject";
  try {
    await reviewDocument(actor, documentId, decision, formText(form, "reason") || null, await currentRequestId());
    sendTextsSoon();
  } catch (error) {
    return errorToFormState(error, { operation: "review_document" });
  }
  revalidatePath("/ops/riders");
  return { ok: true, message: decision === "approve" ? "Approved." : "Rejected. The rider will see why." };
}
