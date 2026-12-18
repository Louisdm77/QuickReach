"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformStaff } from "@/modules/identity/server";
import { previewAnnouncement, sendAnnouncement, stopBanner } from "@/modules/operations/server";
import { currentRequestId } from "@/platform/request";
import { errorToFormState, formText } from "../../_lib/form-state";

export type AnnouncementState = {
  error?: string;
  values?: { audience: string; cityId: string; title: string; body: string; push: string; banner: string };
  preview?: { people: number; reachable: number };
  sent?: { reachable: number; banner: boolean };
};

const read = (form: FormData) => ({
  audience: formText(form, "audience"),
  cityId: formText(form, "cityId"),
  title: formText(form, "title"),
  body: formText(form, "body"),
  push: form.get("push") === "on" ? "on" : "",
  banner: form.get("banner") === "on" ? "on" : "",
});

/** Step 1: check the text and count who would get it. Nothing is sent. */
export async function previewAnnouncementAction(_prev: AnnouncementState, form: FormData): Promise<AnnouncementState> {
  const { actor } = await requirePlatformStaff("/ops/announcements");
  const values = read(form);
  if (values.title.trim().length < 3 || values.body.trim().length < 5) return { error: "Write a title and a message.", values };
  if (!values.push && !values.banner) return { error: "Tick a phone notification, a banner in the app, or both.", values };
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
    const sent = await sendAnnouncement(
      actor,
      { audience: values.audience, cityId: values.cityId || null, title: values.title, body: values.body, push: values.push === "on", banner: values.banner === "on" },
      await currentRequestId(),
    );
    revalidatePath("/ops/announcements");
    return { sent };
  } catch (error) {
    return { error: errorToFormState(error, { operation: "send_announcement" }).error ?? "Couldn't send it.", values };
  }
}

/** Turn a banner off for everyone. */
export async function stopBannerAction(bannerId: string, _prev: { error?: string; ok?: boolean }): Promise<{ error?: string; ok?: boolean }> {
  const { actor } = await requirePlatformStaff("/ops/announcements");
  try {
    await stopBanner(actor, bannerId, await currentRequestId());
    revalidatePath("/ops/announcements");
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return { error: errorToFormState(error, { operation: "stop_banner" }).error ?? "Couldn't turn it off." };
  }
}
