"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import { deliveryRequestSchema, type QuoteView } from "@/modules/logistics";
import { cancelDelivery, createDeliveryRequest, quoteDelivery } from "@/modules/logistics/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText, formValues, zodFieldErrors } from "../_lib/form-state";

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
  try {
    ({ reference } = await createDeliveryRequest(actor, organizationId, formText(form, "quoteId"), parsed.data, await currentRequestId()));
  } catch (error) {
    return { ...errorToFormState(error, { operation: "create_delivery", values }), at: Date.now() };
  }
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
  revalidatePath(`/business/${slug}/deliveries/${reference}`);
  return { ok: true };
}
