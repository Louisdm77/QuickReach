"use server";

import { revalidatePath } from "next/cache";
import { getActor, getSession } from "@/modules/identity/server";
import { recordManualBusinessPayout, recordManualRiderPayout } from "@/modules/payments/server";
import { parseMajor } from "@/platform/money";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../_lib/form-state";

async function staffActor() {
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return null;
  const actor = await getActor();
  return actor && actor.platformRoles.length > 0 ? actor : null;
}

/** Record that a rider was paid outside the app. The rider id is bound on the server. */
export async function recordRiderPayoutAction(driverId: string, currency: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const values = { amount: formText(form, "amount"), note: formText(form, "note") };
  let amountMinor: bigint;
  try {
    amountMinor = parseMajor(values.amount.replaceAll(",", "").trim(), currency as "NGN").amountMinor;
  } catch {
    return { fieldErrors: { amount: "Enter an amount, for example 12000." }, values };
  }
  try {
    await recordManualRiderPayout(actor, driverId, amountMinor, values.note, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "record_rider_payout", values });
  }
  revalidatePath("/ops/payouts");
  return { ok: true, message: "Payment recorded. The rider can see it in their Earnings." };
}

/** Record that a business was paid its item money outside the app. */
export async function recordBusinessPayoutAction(organizationId: string, currency: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const values = { amount: formText(form, "amount"), note: formText(form, "note") };
  let amountMinor: bigint;
  try {
    amountMinor = parseMajor(values.amount.replaceAll(",", "").trim(), currency as "NGN").amountMinor;
  } catch {
    return { fieldErrors: { amount: "Enter an amount, for example 12000." }, values };
  }
  try {
    await recordManualBusinessPayout(actor, organizationId, amountMinor, values.note, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "record_business_payout", values });
  }
  revalidatePath("/ops/business-pay");
  return { ok: true, message: "Payment recorded. The business can see it on its Money page." };
}
