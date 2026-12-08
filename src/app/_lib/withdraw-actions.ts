"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/modules/identity/server";
import { type PayoutOwner, savePayoutAccount, saveWithdrawalPin, withdraw } from "@/modules/payments/server";
import { parseMajor } from "@/platform/money";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "./form-state";

type Who = { kind: "driver" } | { kind: "organization"; organizationId: string; slug: string } | { kind: "branch"; organizationId: string; branchId: string; slug: string };

/** Riders act for themselves (never an id from the page); businesses by their id, which the service checks. */
async function resolve(who: Who): Promise<{ actor: NonNullable<Awaited<ReturnType<typeof getActor>>>; owner: PayoutOwner; path: string } | null> {
  const actor = await getActor();
  if (!actor) return null;
  if (who.kind === "driver") return actor.driverId ? { actor, owner: { kind: "driver", driverId: actor.driverId }, path: "/rider/earnings" } : null;
  if (who.kind === "organization") return { actor, owner: { kind: "organization", organizationId: who.organizationId }, path: `/business/${who.slug}/money` };
  return { actor, owner: { kind: "branch", organizationId: who.organizationId, branchId: who.branchId }, path: `/business/${who.slug}/money` };
}

export async function saveBankAccountAction(who: Who, _prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await resolve(who);
  if (!ctx) return { error: "Please sign in again." };
  const values = { bankCode: formText(form, "bankCode"), accountNumber: formText(form, "accountNumber") };
  try {
    const saved = await savePayoutAccount(ctx.actor, ctx.owner, values, await currentRequestId());
    revalidatePath(ctx.path);
    return { ok: true, message: `Saved: ${saved.accountName}, ${saved.bankName} ••••${saved.last4}.` };
  } catch (error) {
    return errorToFormState(error, { operation: "save_bank_account", values });
  }
}

export async function saveWithdrawalPinAction(who: Who, _prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await resolve(who);
  if (!ctx) return { error: "Please sign in again." };
  const pin = formText(form, "pin");
  const confirmPin = formText(form, "confirmPin");
  if (pin !== confirmPin) return { error: "The new PINs do not match." };
  try {
    await saveWithdrawalPin(ctx.actor, pin, formText(form, "currentPin") || null, await currentRequestId());
    revalidatePath(ctx.path);
    return { ok: true, message: "Your personal withdrawal PIN has been saved." };
  } catch (error) {
    return errorToFormState(error, { operation: "save_withdrawal_pin" });
  }
}

export async function withdrawAction(who: Who, currency: string, _prev: FormState, form: FormData): Promise<FormState> {
  const ctx = await resolve(who);
  if (!ctx) return { error: "Please sign in again." };
  const values = { amount: formText(form, "amount") };
  let amountMinor: bigint;
  try {
    amountMinor = parseMajor(values.amount.replaceAll(",", "").trim(), currency as "NGN").amountMinor;
  } catch {
    return { fieldErrors: { amount: "Enter an amount, for example 5000." }, values };
  }
  try {
    const status = await withdraw(ctx.actor, ctx.owner, amountMinor, formText(form, "pin"), await currentRequestId());
    revalidatePath(ctx.path);
    return {
      ok: true,
      message: status === "paid" ? "Sent to your bank." : status === "failed" ? "The bank didn't accept it. Your balance is unchanged." : "On its way to your bank. It usually arrives within minutes.",
    };
  } catch (error) {
    return errorToFormState(error, { operation: "withdraw", values });
  }
}
