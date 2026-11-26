import "server-only";
import { randomUUID } from "node:crypto";
import { type Actor, authorize, decide } from "@/modules/access";
import { db, type Sql, type Tx } from "@/platform/db";
import { NotFoundError, ValidationError } from "@/platform/errors";
import { bucketExists, createSignedDownload, createSignedUpload, DELIVERY_PHOTOS_BUCKET, storedObject } from "@/platform/storage";

/**
 * Proof-of-delivery photos: at the drop-off the rider takes a photo of the
 * receiver holding the package (after asking; if they say no, the package in
 * their hands), as well as taking the delivery code. The sender (business or
 * person) and Deliverr staff can see it for PHOTO_DAYS days.
 *
 * Required only once the storage bucket exists (its migration has run on
 * Supabase), so riders are never stuck before then.
 */
export const PHOTO_DAYS = 90;
const MAX_BYTES = 5 * 1024 * 1024;
const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
/** A photo may be taken while the rider has the package. */
const WITH_PACKAGE = ["picked_up", "in_transit", "failed"];

/** Whether riders must take a photo at the drop-off (the bucket is set up). */
export function deliveryPhotosRequired(sql: Sql | Tx = db()): Promise<boolean> {
  return bucketExists(sql, DELIVERY_PHOTOS_BUCKET);
}

/** Step 1: a one-time link to upload the photo into this delivery's folder. */
export async function startDeliveryPhotoUpload(actor: Actor, reference: string, mimeType: string, size: number): Promise<{ uploadUrl: string; path: string }> {
  const ext = EXTENSION[mimeType];
  if (!ext) throw ValidationError("photo.type_invalid", "Take a photo (JPG or PNG).");
  if (!Number.isFinite(size) || size <= 0 || size > MAX_BYTES) throw ValidationError("photo.too_large", "That photo is too big. The limit is 5 MB.");
  const [d] = await db()<{ id: string; status: string; assigned_driver_id: string | null }[]>`
    select id, status, assigned_driver_id from logistics.deliveries where reference = ${reference}`;
  if (!d) throw NotFoundError("delivery");
  authorize(actor, "deliveries.update_status", { assignedDriverId: d.assigned_driver_id ?? "none" });
  if (!WITH_PACKAGE.includes(d.status)) throw ValidationError("photo.wrong_step", "Take the photo when you hand over the package.");
  const path = `${d.id}/${randomUUID()}.${ext}`;
  const { uploadUrl } = await createSignedUpload(DELIVERY_PHOTOS_BUCKET, path);
  return { uploadUrl, path };
}

/**
 * Checked inside the hand-over: the photo really arrived, is an image and
 * belongs to this delivery. Returns the path to keep (null when photos aren't
 * set up yet). Throws before the code is checked, so no code attempt is used.
 */
export async function requirePhoto(tx: Tx, deliveryId: string, path: string | null): Promise<string | null> {
  if (!(await deliveryPhotosRequired(tx))) return null;
  const missing = () => ValidationError("photo.missing", "Take a photo of the receiver holding the package first.");
  if (!path || !path.startsWith(`${deliveryId}/`) || path.includes("..")) throw missing();
  const file = await storedObject(tx, DELIVERY_PHOTOS_BUCKET, path);
  if (!file) throw missing();
  if (!file.mimeType.startsWith("image/") || file.size > MAX_BYTES) throw ValidationError("photo.type_invalid", "That file isn't a photo. Take the photo again.");
  return path;
}

/**
 * A short-lived link to the delivery photo for whoever may see it: the
 * business that sent it, the person who sent a package, and Deliverr staff
 * for that city. Null when there is no photo (or it is over PHOTO_DAYS old).
 */
export async function deliveryPhotoUrl(actor: Actor, reference: string): Promise<string | null> {
  const [d] = await db()<{ organization_id: string; city_id: string; sender_customer_id: string | null; photo_path: string | null }[]>`
    select d.organization_id, d.city_id, r.sender_customer_id, p.photo_path
    from logistics.deliveries d
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    left join logistics.proof_of_delivery p on p.delivery_id = d.id and p.captured_at > now() - make_interval(days => ${PHOTO_DAYS})
    where d.reference = ${reference}`;
  if (!d) throw NotFoundError("delivery");
  const business = decide(actor, "deliveries.view", { organizationId: d.organization_id, cityId: d.city_id }).allowed;
  const sender = d.sender_customer_id !== null && decide(actor, "customer.deliveries.track", { customerId: d.sender_customer_id }).allowed;
  if (!business && !sender) throw NotFoundError("delivery");
  if (!d.photo_path) return null;
  return createSignedDownload(DELIVERY_PHOTOS_BUCKET, d.photo_path, 300);
}

/** Whether a delivery has a photo that can still be shown (for "See photo" links). */
export async function hasDeliveryPhoto(deliveryId: string): Promise<boolean> {
  const [row] = await db()<{ ok: boolean }[]>`
    select exists (select 1 from logistics.proof_of_delivery
                   where delivery_id = ${deliveryId} and photo_path is not null
                     and captured_at > now() - make_interval(days => ${PHOTO_DAYS})) as ok`;
  return row?.ok ?? false;
}
