"use server";

import { revalidatePath } from "next/cache";
import { finishDocumentUpload, finishRiderPhotoUpload, startDocumentUpload, startRiderPhotoUpload } from "@/modules/fleet/server";
import { getSession } from "@/modules/identity/server";
import { isAppError } from "@/platform/errors";
import { logger } from "@/platform/logging";
import { currentRequestId } from "@/platform/request";
import { uploadLimitMessage } from "../_lib/upload-limit";

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

const fail = (error: unknown, operation: string): { ok: false; error: string } => {
  if (isAppError(error)) return { ok: false, error: error.publicMessage };
  logger.error({ err: error, operation }, "document upload failed");
  return { ok: false, error: "The upload didn't work. Please try again." };
};

export async function startDocumentUploadAction(kind: string, mimeType: string, size: number): Promise<Result<{ uploadUrl: string; path: string }>> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Please sign in again." };
  const limited = await uploadLimitMessage(session.userId);
  if (limited) return { ok: false, error: limited };
  try {
    return { ok: true, ...(await startDocumentUpload(session.userId, String(kind), String(mimeType), Number(size))) };
  } catch (error) {
    return fail(error, "start_document_upload");
  }
}

export async function finishDocumentUploadAction(kind: string, path: string): Promise<Result<object>> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Please sign in again." };
  try {
    await finishDocumentUpload(session.userId, String(kind), String(path), await currentRequestId());
  } catch (error) {
    return fail(error, "finish_document_upload");
  }
  revalidatePath("/rider");
  return { ok: true };
}

export async function startRiderPhotoUploadAction(mimeType: string, size: number): Promise<Result<{ uploadUrl: string; path: string }>> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Please sign in again." };
  const limited = await uploadLimitMessage(session.userId);
  if (limited) return { ok: false, error: limited };
  try {
    return { ok: true, ...(await startRiderPhotoUpload(session.userId, String(mimeType), Number(size))) };
  } catch (error) {
    return fail(error, "start_rider_photo_upload");
  }
}

export async function finishRiderPhotoUploadAction(path: string): Promise<Result<object>> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Please sign in again." };
  try {
    await finishRiderPhotoUpload(session.userId, String(path), await currentRequestId());
  } catch (error) {
    return fail(error, "finish_rider_photo_upload");
  }
  revalidatePath("/rider");
  revalidatePath("/riders");
  return { ok: true };
}
