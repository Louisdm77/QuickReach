"use server";

import { revalidatePath } from "next/cache";
import { getActor, getSession } from "@/modules/identity/server";
import { replyAsAgent, saveSupportContact, setTicketStatus } from "@/modules/support/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, formChecked, type FormState, formText, formValues } from "../_lib/form-state";
import { sendTextsSoon } from "../_lib/send-texts";

async function staffActor() {
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return null;
  const actor = await getActor();
  return actor && actor.platformRoles.length > 0 ? actor : null;
}

/** Answer a conversation; the person gets a phone notification. */
export async function agentReplyAction(reference: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const values = formValues(form, ["message"]);
  try {
    await replyAsAgent(actor, reference, values.message ?? "", formChecked(form, "resolve"), await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "support_reply", values });
  }
  sendTextsSoon();
  revalidatePath("/ops/support");
  revalidatePath(`/ops/support/${reference}`);
  return { ok: true };
}

/** Mark solved, close, or reopen. */
export async function ticketStatusAction(reference: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const status = formText(form, "status");
  if (status !== "resolved" && status !== "closed" && status !== "open") return { error: "Unknown action." };
  try {
    await setTicketStatus(actor, reference, status, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "support_status" });
  }
  revalidatePath("/ops/support");
  revalidatePath(`/ops/support/${reference}`);
  return { ok: true, message: status === "open" ? "Reopened." : status === "resolved" ? "Marked as solved." : "Closed." };
}

/** The phone, WhatsApp, email and hours shown on everyone's Help page. */
export async function supportContactAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const values = formValues(form, ["phone", "whatsapp", "email", "hours"]);
  try {
    await saveSupportContact(actor, { phone: values.phone ?? "", whatsapp: values.whatsapp ?? "", email: values.email ?? "", hours: values.hours ?? "" }, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "support_contact", values });
  }
  revalidatePath("/ops/support");
  revalidatePath("/help");
  return { ok: true, message: "Saved. Everyone now sees these on the Help page." };
}
