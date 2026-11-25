"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/modules/identity/server";
import { type PayoutOwner, savePayoutAccount, withdraw } from "@/modules/payments/server";
import { parseMajor } from "@/platform/money";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "./form-state";
import { sendTextsSoon } from "@/app/_lib/send-texts";

type Who = { kind: "driver" } | { kind: "organization"; organizationId: string; slug: string };

/** Riders act for themselves (never an id from the page); businesses by their id, which the service checks. */
async function resolve(who: Who): Promise<{ actor: NonNullable<Awaited<ReturnType<typeof getActor>>>; owner: PayoutOwner; path: string } | null> {
  const actor = await getActor();
  if (!actor) return null;
  if (who.kind === "driver") return actor.driverId ? { actor, owner: { kind: "driver", driverId: actor.driverId }, path: "/rider/earnings" } : null;
  return { actor, owner: { kind: "organization", organizationId: who.organizationId }, path: `/business/${who.slug}/money` };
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
    const status = await withdraw(ctx.actor, ctx.owner, amountMinor, await currentRequestId());
    sendTextsSoon();
    revalidatePath(ctx.path);
    return {
      ok: true,
      message: status === "paid" ? "Sent to your bank." : status === "failed" ? "The bank didn't accept it. Your balance is unchanged." : "On its way to your bank. It usually arrives within minutes.",
    };
  } catch (error) {
    return errorToFormState(error, { operation: "withdraw", values });
  }
}
