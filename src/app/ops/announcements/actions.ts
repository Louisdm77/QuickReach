"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformStaff } from "@/modules/identity/server";
import { previewAnnouncement, sendAnnouncement } from "@/modules/operations/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, formText } from "../../_lib/form-state";

export type AnnouncementState = {
  error?: string;
  values?: { audience: string; cityId: string; title: string; body: string };
  preview?: { people: number; reachable: number };
  sent?: { reachable: number };
};

const read = (form: FormData) => ({ audience: formText(form, "audience"), cityId: formText(form, "cityId"), title: formText(form, "title"), body: formText(form, "body") });

/** Step 1: check the text and count who would get it. Nothing is sent. */
export async function previewAnnouncementAction(_prev: AnnouncementState, form: FormData): Promise<AnnouncementState> {
  const { actor } = await requirePlatformStaff("/ops/announcements");
  const values = read(form);
  if (values.title.trim().length < 3 || values.body.trim().length < 5) return { error: "Write a title and a message.", values };
  try {
    return { values, preview: await previewAnnouncement(actor, values.audience, values.cityId || null) };
  } catch (error) {
    return { error: errorToFormState(error, { operation: "preview_announcement" }).error ?? "Couldn't check that.", values };
  }
}

/** Step 2: send it. */
export async function sendAnnouncementAction(_prev: AnnouncementState, form: FormData): Promise<AnnouncementState> {
  const { actor } = await requirePlatformStaff("/ops/announcements");
  const values = read(form);
  try {
    const sent = await sendAnnouncement(actor, { ...values, cityId: values.cityId || null }, await currentRequestId());
    revalidatePath("/ops/announcements");
    return { sent };
  } catch (error) {
    return { error: errorToFormState(error, { operation: "send_announcement" }).error ?? "Couldn't send it.", values };
  }
}
