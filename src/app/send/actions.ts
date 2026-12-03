"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { type PersonalQuote, sendPackageSchema } from "@/modules/logistics";
import { cancelMySend, createPersonalDelivery, payForSend, quotePersonalDelivery, requestRider } from "@/modules/logistics/server";
import { consumeRateLimit } from "@/platform/rate-limit/limiter";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText, formValues, zodFieldErrors } from "../_lib/form-state";
import { sendTextsSoon } from "../_lib/send-texts";

/** `at` orders the two steps' results so the form shows whichever answered last. */
export type SendState = FormState & { quote?: PersonalQuote; at?: number };

const FIELDS = [
  "senderName",
  "senderPhone",
  "pickupLine1",
  "pickupArea",
  "pickupLandmark",
  "pickupLatitude",
  "pickupLongitude",
  "pickupAccuracyM",
  "recipientName",
  "recipientPhone",
  "line1",
  "area",
  "landmark",
  "instructions",
  "latitude",
  "longitude",
  "accuracyM",
  "sizeClass",
  "packageDescription",
] as const;

function parse(form: FormData) {
  const values = formValues(form, FIELDS);
  return {
    values,
    parsed: sendPackageSchema.safeParse({
      ...values,
      pickupLatitude: values.pickupLatitude || undefined,
      pickupLongitude: values.pickupLongitude || undefined,
      pickupAccuracyM: values.pickupAccuracyM || null,
      latitude: values.latitude || undefined,
      longitude: values.longitude || undefined,
      accuracyM: values.accuracyM || null,
    }),
  };
}

/** Step 1: the server works out the price. Nothing is booked yet. */
export async function quoteSendAction(_prev: SendState, form: FormData): Promise<SendState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again.", at: Date.now() };
  const { values, parsed } = parse(form);
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values, at: Date.now() };
  try {
    const rate = await consumeRateLimit("sends.quote", actor.userId, 20, 60);
    if (!rate.allowed) return { error: "Too many quote requests. Please wait a minute and try again.", values, at: Date.now() };
    return { quote: await quotePersonalDelivery(actor, parsed.data, await currentRequestId()), values, at: Date.now() };
  } catch (error) {
    return { ...errorToFormState(error, { operation: "quote_send", values }), at: Date.now() };
  }
}

/** Step 2: book it and go to Paystack's secure page to pay. */
export async function placeSendAction(_prev: SendState, form: FormData): Promise<SendState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again.", at: Date.now() };
  const { values, parsed } = parse(form);
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values, at: Date.now() };
  let checkoutUrl: string;
  try {
    ({ checkoutUrl } = await createPersonalDelivery(actor, formText(form, "quoteId"), parsed.data, await currentRequestId()));
  } catch (error) {
    return { ...errorToFormState(error, { operation: "place_send", values }), at: Date.now() };
  }
  redirect(checkoutUrl as Route);
}

export async function paySendAgainAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  let url: string;
  try {
    url = (await payForSend(actor, formText(form, "reference"), await currentRequestId())).checkoutUrl;
  } catch (error) {
    return errorToFormState(error, { operation: "pay_send" });
  }
  redirect(url as Route);
}

export async function cancelSendAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const reference = formText(form, "reference");
  try {
    await cancelMySend(actor, reference, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "cancel_send" });
  }
  sendTextsSoon(); // tells the rider
  revalidatePath(`/send/${reference}`);
  return { ok: true };
}

/** Ask one of the free riders to take the package. */
export async function requestSendRiderAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const reference = formText(form, "reference");
  try {
    await requestRider(actor, reference, formText(form, "driverId"), await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "request_rider_send" });
  }
  sendTextsSoon(); // tells the rider
  revalidatePath(`/send/${reference}`);
  return { ok: true };
}
