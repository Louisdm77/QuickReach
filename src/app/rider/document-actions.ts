"use server";

import { revalidatePath } from "next/cache";
import { finishDocumentUpload, startDocumentUpload } from "@/modules/fleet/server";
import { getSession } from "@/modules/identity/server";
import { isAppError } from "@/platform/errors";
import { logger } from "@/platform/logging";
import { currentRequestId } from "@/platform/request";
import { sendTextsSoon } from "@/app/_lib/send-texts";

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

const fail = (error: unknown, operation: string): { ok: false; error: string } => {
  if (isAppError(error)) return { ok: false, error: error.publicMessage };
  logger.error({ err: error, operation }, "document upload failed");
  return { ok: false, error: "The upload didn't work. Please try again." };
};

export async function startDocumentUploadAction(kind: string, mimeType: string, size: number): Promise<Result<{ uploadUrl: string; path: string }>> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Please sign in again." };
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
    sendTextsSoon();
  } catch (error) {
    return fail(error, "finish_document_upload");
  }
  revalidatePath("/rider");
  return { ok: true };
}
