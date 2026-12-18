"use server";

import { revalidatePath } from "next/cache";
import { getActor, getSession } from "@/modules/identity/server";
import { checkRefundWithProvider, MAX_SHOP_COMMISSION_BPS, recordManualBusinessPayout, recordManualRiderPayout, retryFailedRefund, saveShopCommission, setShopCommission } from "@/modules/payments/server";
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

/** Retry a refund Paystack definitely refused. Asks Paystack first; needs a reason and a fresh two-step sign-in; audited. */
export async function retryRefundAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const values = { reason: formText(form, "reason") };
  if (values.reason.trim().length < 3) return { fieldErrors: { reason: "Say why you are retrying this refund." }, values };
  try {
    const result = await retryFailedRefund(actor, formText(form, "refundId"), values.reason, await currentRequestId());
    revalidatePath("/ops/money");
    if (result === "sent") return { ok: true, message: "Sent to Paystack again. It shows as refunded once Paystack confirms." };
    if (result === "failed") return { error: "Paystack refused it again. Refund by bank transfer and note it in the history.", values };
    return { error: "Paystack didn't give a clear answer, so this refund may still go through. It is now awaiting confirmation; don't refund it another way.", values };
  } catch (error) {
    return errorToFormState(error, { operation: "retry_refund", values });
  }
}

/** Ask Paystack about one refund now. */
export async function checkRefundAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  try {
    const r = await checkRefundWithProvider(actor, formText(form, "refundId"), await currentRequestId());
    revalidatePath("/ops/money");
    const said = r.providerStatus ? `Paystack says: ${r.providerStatus}.` : "Paystack has no record of it yet.";
    const meaning = r.status === "succeeded" ? "Refunded." : r.status === "failed" ? "It failed, so it can be retried." : "Still in progress.";
    return { ok: true, message: `${said} ${meaning}` };
  } catch (error) {
    return errorToFormState(error, { operation: "check_refund" });
  }
}

/** Give one shop its own commission rate, or put it back on the main rate. Needs a reason; audited. */
export async function setShopCommissionAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const values = { organizationId: formText(form, "organizationId"), intent: formText(form, "intent"), commission: formText(form, "commission").trim(), reason: formText(form, "reason") };
  const reset = values.intent === "reset";
  if (!values.organizationId) return { fieldErrors: { organizationId: "Choose a shop." }, values };
  let bps: number | null = null;
  if (!reset) {
    const percent = Number(values.commission);
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(values.commission) || percent > MAX_SHOP_COMMISSION_BPS / 100) {
      return { fieldErrors: { commission: `Enter a percentage from 0 to ${MAX_SHOP_COMMISSION_BPS / 100}, for example 8.` }, values };
    }
    bps = Math.round(percent * 100);
  }
  try {
    await setShopCommission(actor, values.organizationId, bps, values.reason, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "set_shop_commission", values });
  }
  revalidatePath("/ops/money");
  return { ok: true, message: reset ? "Back on the main rate for new orders." : `Saved. New orders from this shop pay ${bps! / 100}% commission.` };
}
