"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSession } from "@/modules/identity/server";
import { openTicket, replyToMyTicket } from "@/modules/support/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formValues } from "../_lib/form-state";
import { sendTextsSoon } from "@/app/_lib/send-texts";

/** Start a conversation with support, then open it. */
export async function openTicketAction(_prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };
  const values = formValues(form, ["topic", "reference", "message"]);
  let reference: string;
  try {
    ({ reference } = await openTicket(session.userId, { topic: values.topic ?? "", message: values.message ?? "", reference: values.reference || null }, await currentRequestId()));
    sendTextsSoon();
  } catch (error) {
    return errorToFormState(error, { operation: "open_ticket", values });
  }
  redirect(`/help/${reference}?sent=1` as Route);
}

/** Another message in one of the person's conversations. */
export async function replyTicketAction(reference: string, _prev: FormState, form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };
  const values = formValues(form, ["message"]);
  try {
    await replyToMyTicket(session.userId, reference, values.message ?? "", await currentRequestId());
    sendTextsSoon();
  } catch (error) {
    return errorToFormState(error, { operation: "reply_ticket", values });
  }
  revalidatePath(`/help/${reference}`);
  return { ok: true };
}
