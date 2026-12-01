import "server-only";
import type { Sql, Tx } from "../db";
import { coreEnv } from "../config/env";
import { supabaseServer } from "../supabase";

/**
 * Private file storage (Supabase Storage). Uploads go straight from the
 * browser to storage with a one-time link, so large photos never pass through
 * our server. Access rules live in the database (storage.objects policies);
 * these helpers act as the signed-in person, so those rules always apply.
 */
export const RIDER_DOCUMENTS_BUCKET = "rider-documents";
export const RIDER_PHOTOS_BUCKET = "rider-photos";

export class StorageError extends Error {
  override name = "StorageError";
}

/** A one-time upload link for a path the signed-in person is allowed to write. */
export async function createSignedUpload(bucket: string, path: string): Promise<{ uploadUrl: string }> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(path);
  if (error || !data) throw new StorageError(`could not create upload link: ${error?.message ?? "no data"}`);
  return { uploadUrl: data.signedUrl };
}

/** A short-lived link to view a private file, if the signed-in person may read it. */
export async function createSignedDownload(bucket: string, path: string, seconds = 300): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, seconds);
  return error || !data ? null : data.signedUrl;
}

/** Public URL for an object in a public bucket. */
export async function publicObjectUrl(bucket: string, path: string): Promise<string> {
  // Public object URLs do not need an authenticated Supabase client or request cookies.
  const { SUPABASE_URL } = coreEnv();
  const base = SUPABASE_URL.replace(/\/+$/, "");
  const objectPath = path.split("/").map(encodeURIComponent).join("/");
  return `${base}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectPath}`;
}

/** Size and type of an uploaded file, read from storage's own records. Null if it isn't there. */
export async function storedObject(sql: Sql | Tx, bucket: string, path: string): Promise<{ size: number; mimeType: string } | null> {
  const [exists] = await sql<{ ok: boolean }[]>`select to_regclass('storage.objects') is not null as ok`;
  if (!exists?.ok) return null;
  const [row] = await sql<{ size: string | null; mime: string | null }[]>`
    select metadata ->> 'size' as size, metadata ->> 'mimetype' as mime
    from storage.objects where bucket_id = ${bucket} and name = ${path}`;
  if (!row) return null;
  return { size: Number(row.size ?? 0), mimeType: row.mime ?? "application/octet-stream" };
}
