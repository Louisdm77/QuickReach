"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CITY_STATUSES, setCityStatus, setDeliveryArea } from "@/modules/geo/server";
import { getActor, getSession } from "@/modules/identity/server";
import { savePriceSettings } from "@/modules/pricing/server";
import { parseMajor } from "@/platform/money";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, type FormState, formText } from "../_lib/form-state";

async function staffActor() {
  const session = await getSession();
  if (!session || session.assuranceLevel !== "aal2") return null;
  const actor = await getActor();
  return actor && actor.platformRoles.length > 0 ? actor : null;
}

const areaSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number({ message: "Enter a radius in km." }).min(1, "At least 1 km.").max(80, "At most 80 km."),
});

export async function setDeliveryAreaAction(cityId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const parsed = areaSchema.safeParse({ latitude: formText(form, "latitude"), longitude: formText(form, "longitude"), radiusKm: formText(form, "radiusKm") });
  if (!parsed.success) return { fieldErrors: { radiusKm: parsed.error.issues[0]?.message ?? "Check the values." } };
  try {
    await setDeliveryArea(actor, cityId, parsed.data, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "set_delivery_area" });
  }
  revalidatePath(`/ops/cities/${slug}`);
  return { ok: true, message: `Delivery area saved: ${parsed.data.radiusKm} km around the centre point.` };
}

const PRICE_FIELDS = ["baseFee", "perKm", "minimum", "maximum", "express", "large", "bulky", "serviceFee", "serviceFeePercent"] as const;

export async function savePricesAction(cityId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const values = Object.fromEntries(PRICE_FIELDS.map((k) => [k, formText(form, k)]));
  const fieldErrors: Record<string, string> = {};
  const amount = (key: (typeof PRICE_FIELDS)[number], required: boolean): bigint | null => {
    const raw = (values[key] ?? "").trim();
    if (raw === "") {
      if (required) fieldErrors[key] = "Required.";
      return null;
    }
    try {
      const m = parseMajor(raw, "NGN");
      if (m.amountMinor < 0n) throw new Error("negative");
      return m.amountMinor;
    } catch {
      fieldErrors[key] = "Enter an amount in naira, for example 1500.";
      return null;
    }
  };
  const settings = {
    baseFeeMinor: amount("baseFee", true),
    perKmMinor: amount("perKm", true),
    minimumMinor: amount("minimum", true),
    maximumMinor: amount("maximum", false),
    expressSurchargeMinor: amount("express", false),
    largeSurchargeMinor: amount("large", false),
    bulkySurchargeMinor: amount("bulky", false),
    serviceFeeMinor: amount("serviceFee", false),
    serviceFeeBps: null as number | null,
  };
  if (settings.maximumMinor !== null && settings.minimumMinor !== null && settings.maximumMinor < settings.minimumMinor) {
    fieldErrors.maximum = "The maximum must be at least the minimum.";
  }
  const shareRaw = formText(form, "riderShare").trim() || "80";
  const sharePct = Number(shareRaw);
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(shareRaw) || sharePct > 100) fieldErrors.riderShare = "Enter a percentage from 0 to 100, for example 80.";
  const riderShareBps = Math.round(sharePct * 100);
  const servicePctRaw = (values.serviceFeePercent ?? "").trim() || "5";
  const servicePct = Number(servicePctRaw);
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(servicePctRaw) || servicePct > 100) fieldErrors.serviceFeePercent = "Enter a percentage from 0 to 100.";
  settings.serviceFeeBps = Math.round(servicePct * 100);
  settings.serviceFeeMinor = null;
  values.serviceFeePercent = servicePctRaw;
  values.riderShare = shareRaw;
  if (Object.keys(fieldErrors).length > 0 || settings.baseFeeMinor === null || settings.perKmMinor === null || settings.minimumMinor === null) {
    return { fieldErrors, values };
  }
  try {
    const { version } = await savePriceSettings(
      actor,
      cityId,
      { ...settings, baseFeeMinor: settings.baseFeeMinor, perKmMinor: settings.perKmMinor, minimumMinor: settings.minimumMinor },
      await currentRequestId(),
      riderShareBps,
    );
    revalidatePath(`/ops/cities/${slug}`);
    return { ok: true, message: `Prices saved (version ${version}). New quotes use them from now.`, values };
  } catch (error) {
    return errorToFormState(error, { operation: "save_prices", values });
  }
}

export async function setCityStatusAction(cityId: string, slug: string, _prev: FormState, form: FormData): Promise<FormState> {
  const actor = await staffActor();
  if (!actor) return { error: "Your session has expired. Sign in again." };
  const status = z.enum(CITY_STATUSES).safeParse(formText(form, "status"));
  if (!status.success) return { error: "Choose a status." };
  try {
    await setCityStatus(actor, cityId, status.data, await currentRequestId());
  } catch (error) {
    return errorToFormState(error, { operation: "set_city_status" });
  }
  revalidatePath(`/ops/cities/${slug}`);
  revalidatePath("/ops");
  return { ok: true, message: status.data === "pilot" ? "Opened for the pilot. Approved businesses can now request deliveries." : `City status set to ${status.data}.` };
}
