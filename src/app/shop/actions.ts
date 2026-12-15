"use server";

import type { Route } from "next";
import { redirect } from "next/navigation";
import { getActor, getSession } from "@/modules/identity/server";
import { checkoutSchema, type OrderQuote } from "@/modules/orders";
import { becomeCustomer, placeOrder, quoteOrder, resumeOrderPayment } from "@/modules/orders/server";
import { consumeRateLimit } from "@/platform/rate-limit/limiter";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText, formValues, zodFieldErrors } from "../_lib/form-state";

/** `at` orders the two steps' results so the form shows whichever answered last. */
export type CheckoutState = FormState & { quote?: OrderQuote; at?: number };

const FIELDS = ["recipientName", "recipientPhone", "fulfillmentMethod", "isGift", "giftNote", "line1", "area", "landmark", "instructions", "latitude", "longitude", "accuracyM", "note", "branchId"] as const;

function parse(slug: string, form: FormData) {
  // The cart is echoed back so the page knows which cart a total belongs to.
  const values: Record<string, string> = { ...formValues(form, FIELDS), items: formText(form, "items") };
  let items: unknown = [];
  try {
    items = JSON.parse(formText(form, "items") || "[]");
  } catch {
    items = [];
  }
  return {
    values,
    parsed: checkoutSchema.safeParse({
      ...values,
      shopSlug: slug,
      fulfillmentMethod: values.fulfillmentMethod || "delivery",
      isGift: form.get("isGift") === "true",
      giftNote: values.giftNote || null,
      items,
      latitude: values.latitude || undefined,
      longitude: values.longitude || undefined,
      accuracyM: values.accuracyM || null,
      branchId: values.branchId || null,
    }),
  };
}

/** "I want to buy": make this a customer account, then go shopping. */
export async function becomeCustomerAction(_prev: FormState, _form: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return { error: "Please sign in again." };
  try {
    await becomeCustomer(session.userId, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "become_customer" });
  }
  redirect("/shop");
}

/** Step 1: the server prices the cart and the delivery. Nothing is ordered yet. */
export async function quoteOrderAction(slug: string, _prev: CheckoutState, form: FormData): Promise<CheckoutState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again.", at: Date.now() };
  const { values, parsed } = parse(slug, form);
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values, at: Date.now() };
  try {
    const rate = await consumeRateLimit("orders.quote", actor.userId, 20, 60);
    if (!rate.allowed) return { error: "Too many quote requests. Please wait a minute and try again.", values, at: Date.now() };
    return { quote: await quoteOrder(actor, parsed.data, await currentRequestId()), values, at: Date.now() };
  } catch (error) {
    return { ...errorToFormState(error, { operation: "quote_order", values }), at: Date.now() };
  }
}

/** Step 2: place the order and go to Paystack's secure page to pay. */
export async function placeOrderAction(slug: string, _prev: CheckoutState, form: FormData): Promise<CheckoutState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again.", at: Date.now() };
  const { values, parsed } = parse(slug, form);
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error), values, at: Date.now() };
  let placed: { reference: string; checkoutUrl: string | null };
  try {
    placed = await placeOrder(actor, formText(form, "quoteId"), parsed.data, await currentRequestId());
  } catch (error) {
    return { ...errorToFormState(error, { operation: "place_order", values }), at: Date.now() };
  }
  if (placed.checkoutUrl) redirect(placed.checkoutUrl as Route);
  redirect(`/orders/${placed.reference}` as Route);
}

/** Pay for an order whose payment page was closed or ran out of time. */
export async function payOrderAgainAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await getActor();
  if (!actor) return { error: "Please sign in again." };
  let url: string;
  try {
    url = (await resumeOrderPayment(actor, formText(form, "reference"), await currentRequestId())).checkoutUrl;
  } catch (error) {
    return errorToFormState(error, { operation: "resume_order_payment" });
  }
  redirect(url as Route);
}
