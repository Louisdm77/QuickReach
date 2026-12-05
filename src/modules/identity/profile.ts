import "server-only";
import { withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ConflictError, ValidationError } from "@/platform/errors";
import { normalizePhone } from "@/platform/phone";
import { randomUUID } from "node:crypto";
import { createSignedUpload, publicObjectUrl, storedObject } from "@/platform/storage";

/**
 * The person's own details: their name and phone number. Everyone can change
 * their own; nobody else's. (A business's name and phone, and a rider's phone,
 * belong to those areas and are changed there.)
 */
export async function updateMyProfile(userId: string, input: { displayName: string; phone: string }, requestId: string): Promise<{ phone: string | null }> {
  const name = input.displayName.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) throw ValidationError("profile.name", "Enter your name.", [{ field: "displayName", issue: "Enter your name." }]);
  let phone: string | null = null;
  if (input.phone.trim() !== "") {
    phone = normalizePhone(input.phone);
    if (!phone) throw ValidationError("profile.phone", "Enter a valid Nigerian phone number, for example 0803 123 4567.", [{ field: "phone", issue: "Not a valid phone number." }]);
  }
  await withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    const [taken] = phone ? await tx`select 1 from identity.users where phone_e164 = ${phone} and id <> ${userId}` : [];
    if (taken) throw ConflictError("profile.phone_taken", "That phone number is already on another Deliverr account.");
    const [before] = await tx<{ display_name: string; phone: string | null }[]>`select display_name, phone_e164 as phone from identity.users where id = ${userId} for update`;
    await tx`
      update identity.users
      set display_name = ${name},
          phone_e164 = ${phone},
          phone_verified_at = case when phone_e164 is distinct from ${phone} then null else phone_verified_at end
      where id = ${userId}`;
    await recordAudit(tx, { actorId: userId, organizationId: null, action: "profile.updated", resourceType: "user", resourceId: userId, before: { name: before?.display_name, phone: before?.phone }, after: { name, phone } });
  });
  return { phone };
}


const USER_PHOTOS_BUCKET = "user-photos";
const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024;
const PROFILE_PHOTO_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export async function startMyProfilePhotoUpload(userId: string, mimeType: string, size: number): Promise<{ uploadUrl: string; path: string }> {
  const extension = PROFILE_PHOTO_TYPES[mimeType];
  if (!extension) throw ValidationError("profile.photo_type", "Choose a JPG, PNG or WebP image.");
  if (!Number.isFinite(size) || size <= 0 || size > MAX_PROFILE_PHOTO_BYTES) {
    throw ValidationError("profile.photo_size", "Your profile photo must be 5 MB or smaller.");
  }
  const path = userId + "/profile-" + randomUUID() + "." + extension;
  const { uploadUrl } = await createSignedUpload(USER_PHOTOS_BUCKET, path);
  return { uploadUrl, path };
}

export async function finishMyProfilePhotoUpload(userId: string, path: string, requestId: string): Promise<string> {
  const pattern = new RegExp("^" + userId + "/profile-[0-9a-f-]{36}\\.(jpg|png|webp)$");
  if (!pattern.test(path)) throw ValidationError("profile.photo_path", "That profile photo upload is not valid.");
  await withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    const object = await storedObject(tx, USER_PHOTOS_BUCKET, path);
    if (!object || object.size <= 0 || object.size > MAX_PROFILE_PHOTO_BYTES || !PROFILE_PHOTO_TYPES[object.mimeType]) {
      throw ConflictError("profile.photo_upload_incomplete", "The profile photo upload didn't finish. Please try again.");
    }
    await tx`update identity.users set profile_photo_path = \${path} where id = \${userId}`;
    await recordAudit(tx, { actorId: userId, organizationId: null, action: "profile.photo_updated", resourceType: "user", resourceId: userId });
  });
  return publicObjectUrl(USER_PHOTOS_BUCKET, path);
}

export async function myProfilePhotoUrl(path: string | null): Promise<string | null> {
  return path ? publicObjectUrl(USER_PHOTOS_BUCKET, path) : null;
}
