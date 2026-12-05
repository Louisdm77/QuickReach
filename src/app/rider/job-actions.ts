"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActor } from "@/modules/identity/server";
import {
  acceptJob,
  arriveAtPickup,
  markRiderOnWay,
  confirmDropoff,
  confirmPickup,
  confirmReturn,
  requestFreshVerificationCode,
  declineJob,

  RELEASE_REASONS,
  releaseJob,
  type ReleaseReason,
  reportCantDeliver,
  reportRiderPosition,
  setRiderOnline,
  startReturn,
} from "@/modules/logistics/server";
import { MISSED_REASONS } from "@/modules/logistics";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../_lib/form-state";
import { sendTextsSoon } from "../_lib/send-texts";

/**
 * Rider job actions. The job reference comes from the form, so every service
 * re-checks that the job belongs to (or is open to) the signed-in rider.
 */
async function run(operation: string, work: (actor: NonNullable<Awaited<ReturnType<typeof getActor>>>, requestId: string) => Promise<void>, message?: string): Promise<FormState> {
  let actor: Awaited<ReturnType<typeof getActor>>;
  try {
    actor = await getActor();
  } catch (error) {
    return errorToFormState(error, { operation });
  }
  if (!actor) return { error: "Please sign in again." };
  try {
    await work(actor, await currentRequestId());
  } catch (error) {
    revalidatePath("/rider");
    return errorToFormState(error, { operation });
  }
  revalidatePath("/rider");
  return { ok: true, ...(message ? { message } : {}) };
}

const reference = (form: FormData) => formText(form, "reference").trim().toUpperCase();

export async function setOnlineAction(_prev: FormState, form: FormData): Promise<FormState> {
  const online = formText(form, "online") === "1";
  return run("rider_set_online", (actor, rid) => setRiderOnline(actor, online, rid));
}

export async function acceptJobAction(_prev: FormState, form: FormData): Promise<FormState> {
  sendTextsSoon(); // tells the customer a rider is coming
  return run("rider_accept_job", (actor, rid) => acceptJob(actor, reference(form), rid));
}

export async function markRiderOnWayAction(_prev: FormState, form: FormData): Promise<FormState> {
  return run("rider_on_way", (actor, rid) => markRiderOnWay(actor, reference(form), rid), "The customer has been told you're on your way.");
}

export async function arriveAtPickupAction(_prev: FormState, form: FormData): Promise<FormState> {
  return run("rider_arrive_pickup", (actor, rid) => arriveAtPickup(actor, reference(form), rid));
}

function readCode(form: FormData): string | null {
  const code = formText(form, "code").replace(/\s/g, "");
  return /^\d{4}$/.test(code) ? code : null;
}

export async function confirmPickupAction(_prev: FormState, form: FormData): Promise<FormState> {
  const code = readCode(form);
  if (!code) return { fieldErrors: { code: "Enter the 4-digit pickup code." } };
  sendTextsSoon(); // tells the customer their package is on the way
  return run("rider_confirm_pickup", (actor, rid) => confirmPickup(actor, reference(form), code, rid), "Package collected. Head to the customer.");
}

export async function requestFreshVerificationCodeAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ref = reference(form);
  const result = await run("rider_request_fresh_verification_code", (actor, rid) => requestFreshVerificationCode(actor, ref, rid), "A replacement verification code has been requested.");
  if (result.ok) sendTextsSoon();
  return result;
}
export async function confirmDropoffAction(_prev: FormState, form: FormData): Promise<FormState> {
  const code = readCode(form);
  if (!code) return { fieldErrors: { code: "Enter the 4-digit delivery code." } };
  const ref = reference(form);
  sendTextsSoon(); // tells the customer (and the shop) it was delivered
  const result = await run("rider_confirm_dropoff", async (actor, rid) => {
    await confirmDropoff(actor, ref, code, rid);
  });
  // The job card disappears once it's done, so show the result on the page itself.
  if (result.ok) redirect(`/rider?delivered=${encodeURIComponent(ref)}` as Route);
  return result;
}

/** At the drop-off but can't hand it over: tells the sender (or shop and customer) at once. */
export async function reportCantDeliverAction(_prev: FormState, form: FormData): Promise<FormState> {
  const reason = formText(form, "reason");
  if (!(reason in MISSED_REASONS)) return { fieldErrors: { reason: "Choose what happened." } };
  const calls = Number.parseInt(formText(form, "calls") || "0", 10);
  sendTextsSoon(); // tells the sender, shop or customer
  return run("rider_cant_deliver", (actor, rid) => reportCantDeliver(actor, reference(form), { reason, calls, note: formText(form, "note") || null }, rid));
}

/** After waiting: take the package back. */
export async function startReturnAction(_prev: FormState, form: FormData): Promise<FormState> {
  sendTextsSoon(); // tells the sender or shop it's coming back
  return run("rider_start_return", (actor, rid) => startReturn(actor, reference(form), rid));
}

/** Back where it was collected: the sender or shop gives the pickup code again. */
export async function confirmReturnAction(_prev: FormState, form: FormData): Promise<FormState> {
  const code = readCode(form);
  if (!code) return { fieldErrors: { code: "Enter the 4-digit pickup code." } };
  sendTextsSoon(); // tells everyone it's back
  const result = await run("rider_confirm_return", (actor, rid) => confirmReturn(actor, reference(form), code, rid));
  if (result.ok) redirect("/rider?returned=1");
  return result;
}

export async function declineJobAction(_prev: FormState, form: FormData): Promise<FormState> {
  return run("rider_decline_job", (actor, rid) => declineJob(actor, reference(form), rid));
}

export async function releaseJobAction(_prev: FormState, form: FormData): Promise<FormState> {
  const reason = formText(form, "reason");
  if (!(reason in RELEASE_REASONS)) return { fieldErrors: { reason: "Choose a reason." } };
  sendTextsSoon(); // alerts other riders
  const result = await run("rider_release_job", (actor, rid) => releaseJob(actor, reference(form), reason as ReleaseReason, rid));
  if (result.ok) redirect("/rider?handed_back=1");
  return result;
}

/**
 * The rider's phone reports where it is (every ~15 seconds while online).
 * Plain values only; the service checks the rider, the time and the numbers.
 */
export async function reportLocationAction(report: { latitude: number; longitude: number; accuracyM: number | null; headingDeg: number | null; speedKmh: number | null; recordedAt: number }): Promise<{ ok: boolean }> {
  const actor = await getActor().catch(() => null); // skip a location update if the login service is slow
  if (!actor?.driverId) return { ok: false };
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const latitude = num(report?.latitude);
  const longitude = num(report?.longitude);
  const recordedAt = num(report?.recordedAt);
  if (latitude === null || longitude === null || recordedAt === null) return { ok: false };
  try {
    const { stored } = await reportRiderPosition(actor, {
      latitude,
      longitude,
      accuracyM: num(report.accuracyM),
      headingDeg: num(report.headingDeg),
      speedKmh: num(report.speedKmh),
      recordedAt: new Date(recordedAt),
    });
    return { ok: stored };
  } catch {
    return { ok: false };
  }
}
