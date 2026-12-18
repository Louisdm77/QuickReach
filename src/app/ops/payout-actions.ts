"use server";

import { revalidatePath } from "next/cache";
import { getActor, getSession } from "@/modules/identity/server";
import { retryRefund } from "@/modules/logistics/server";
import { MAX_SHOP_COMMISSION_BPS, recordManualBusinessPayout, recordManualRiderPayout, saveShopCommission } from "@/modules/payments/server";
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

/** Dehlivar's commission on shop sales (a percentage of the item money), for orders placed from now on. */
export async function saveShopCommissionAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const raw = formText(form, "commission").trim() || "0";
  const values = { commission: raw };
  const percent = Number(raw);
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(raw) || percent > MAX_SHOP_COMMISSION_BPS / 100) {
    return { fieldErrors: { commission: `Enter a percentage from 0 to ${MAX_SHOP_COMMISSION_BPS / 100}, for example 10.` }, values };
  }
  try {
    await saveShopCommission(actor, Math.round(percent * 100), await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "save_shop_commission", values });
  }
  revalidatePath("/ops/money");
  return { ok: true, message: `Saved. New shop orders pay ${percent}% commission.`, values };
}

/** Send a failed refund to Paystack again. Needs a fresh two-step sign-in; audited. */
export async function retryRefundAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const refundId = formText(form, "refundId");
  try {
    const result = await retryRefund(actor, refundId, await currentRequestId());
    revalidatePath("/ops/money");
    if (result === "sent") return { ok: true, message: "Sent to Paystack again. It shows as refunded once Paystack confirms." };
    if (result === "failed") return { error: "Paystack refused it again. Refund by bank transfer and note it in the history." };
    return { error: "Paystack didn't give a clear answer, so this refund may still go through. It is no longer marked failed; don't refund it another way until its status is confirmed." };
  } catch (error) {
    return errorToFormState(error, { operation: "retry_refund" });
  }
}
