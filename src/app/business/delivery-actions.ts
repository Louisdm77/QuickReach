"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { deliveryRequestSchema, type QuoteView } from "@/modules/logistics";
import { cancelDelivery, createDeliveryRequest, quoteDelivery, requestRider, startDeliveryCheckout } from "@/modules/logistics/server";
import { logger } from "@/platform/logging";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText, formValues, zodFieldErrors } from "../_lib/form-state";
import { sendTextsSoon } from "../_lib/send-texts";

/** `at` orders the two actions' results so the form shows whichever answered last. */
export type DeliveryFormState = FormState & { quote?: QuoteView; at?: number };

const FIELDS = [
  "branchId",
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
  "priority",
  "packageDescription",
  "externalReference",
] as const;

function parse(form: FormData) {
  const raw = Object.fromEntries(FIELDS.map((k) => [k, formText(form, k)]));
  return {
    values: formValues(form, FIELDS),
    parsed: deliveryRequestSchema.safeParse({
      ...raw,
      latitude: raw.latitude || undefined,
      longitude: raw.longitude || undefined,
      accuracyM: raw.accuracyM || null,
      priority: raw.priority || "standard",
    }),
  };
}

/** Step 1: price the delivery on the server. Nothing is booked yet. */
export async function quoteDeliveryAction(organizationId: string, _prev: DeliveryFormState, form: FormData): Promise<DeliveryFormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again.", at: Date.now() };
  const { values, parsed } = parse(form);
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values, at: Date.now() };
  try {
    const quote = await quoteDelivery(actor, organizationId, parsed.data, await currentRequestId());
    return { quote, values, at: Date.now() };
  } catch (error) {
    return { ...errorToFormState(error, { operation: "quote_delivery", values }), at: Date.now() };
  }
}

/** Step 2: confirm the quoted price and book the delivery. */
export async function confirmDeliveryAction(organizationId: string, slug: string, _prev: DeliveryFormState, form: FormData): Promise<DeliveryFormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again.", at: Date.now() };
  const { values, parsed } = parse(form);
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values, at: Date.now() };
  let reference: string;
  let checkoutUrl: string | null = null;
  let needsPayment = false;
  const rid = await currentRequestId();
  try {
    const created = await createDeliveryRequest(actor, organizationId, formText(form, "quoteId"), parsed.data, rid);
    reference = created.reference;
    needsPayment = created.needsPayment;
  } catch (error) {
    return { ...errorToFormState(error, { operation: "create_delivery", values }), at: Date.now() };
  }
  sendTextsSoon(); // the customer's text, when the delivery went to riders straight away
  if (needsPayment) {
    try {
      checkoutUrl = (await startDeliveryCheckout(actor, organizationId, reference, rid)).checkoutUrl;
    } catch (error) {
      // The delivery is saved; the business can press "Pay now" on its page.
      logger.warn({ err: error, operation: "start_checkout" }, "could not open payment page");
      redirect(`/business/${slug}/deliveries/${reference}?payment=retry` as Route);
    }
  }
  // Paying online: off to Paystack's secure page, which brings them back to the delivery.
  if (checkoutUrl) redirect(checkoutUrl as Route);
  redirect(`/business/${slug}/deliveries/${reference}?created=1` as Route);
}

/** Cancel before the rider has collected the package. The service re-checks ownership and status. */
export async function cancelDeliveryAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const reference = formText(form, "reference");
  try {
    await cancelDelivery(actor, organizationId, reference, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "cancel_delivery" });
  }
  sendTextsSoon(); // tells the rider (and the customer, for a shop order)
  revalidatePath(`/business/${slug}/deliveries/${reference}`);
  return { ok: true };
}

/** "Pay now" on a delivery waiting for payment (for example after closing the payment page). */
export async function payForDeliveryAction(organizationId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  let url: string;
  try {
    url = (await startDeliveryCheckout(actor, organizationId, formText(form, "reference"), await currentRequestId())).checkoutUrl;
  } catch (error) {
    return errorToFormState(error, { operation: "start_checkout" });
  }
  redirect(url as Route);
}

/** Ask one of the free riders to take this delivery (business deliveries and shop orders). */
export async function requestBusinessRiderAction(organizationId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  const reference = formText(form, "reference");
  try {
    await requestRider(actor, reference, formText(form, "driverId"), await currentRequestId(), { organizationId });
  } catch (error) {
    return errorToFormState(error, { operation: "request_rider_business" });
  }
  sendTextsSoon(); // tells the rider
  revalidatePath(`/business/${slug}/deliveries/${reference}`);
  return { ok: true };
}
