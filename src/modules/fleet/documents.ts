import "server-only";
import { randomUUID } from "node:crypto";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { createSignedDownload, createSignedUpload, publicObjectUrl, RIDER_DOCUMENTS_BUCKET, RIDER_PHOTOS_BUCKET, storedObject } from "@/platform/storage";

/**
 * Rider documents: riders upload photos or PDFs of their papers; staff view
 * them with short-lived links and approve or reject each one.
 */
export const DOCUMENT_KINDS = {
  photo: { label: "A clear photo of your face", required: true },
  government_id: { label: "ID card or NIN slip", required: true },
  drivers_license: { label: "Rider's permit or driver's licence", required: true },
  vehicle_registration: { label: "Motorcycle papers", required: true },
  guarantor_form: { label: "Guarantor form (optional)", required: false },
} as const;
export type DocumentKind = keyof typeof DOCUMENT_KINDS;
export const isDocumentKind = (k: string): k is DocumentKind => k in DOCUMENT_KINDS;

const MAX_BYTES = 5 * 1024 * 1024;
const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

async function myDriver(userId: string): Promise<{ id: string; status: string }> {
  const [d] = await db()<{ id: string; status: string }[]>`select id, status from fleet.drivers where user_id = ${userId}`;
  if (!d) throw ForbiddenError("rider.not_a_rider");
  if (d.status === "offboarded" || d.status === "suspended") throw ForbiddenError("rider.inactive");
  return d;
}

/** Step 1: a one-time upload link into the rider's own folder. */
export async function startDocumentUpload(userId: string, kind: string, mimeType: string, size: number): Promise<{ uploadUrl: string; path: string }> {
  if (!isDocumentKind(kind)) throw ValidationError("document.kind_invalid", "Choose which document this is.");
  const ext = EXTENSION[mimeType];
  if (!ext) throw ValidationError("document.type_invalid", "Upload a photo (JPG or PNG) or a PDF.");
  if (!Number.isFinite(size) || size <= 0 || size > MAX_BYTES) throw ValidationError("document.too_large", "That file is too big. The limit is 5 MB.");
  const driver = await myDriver(userId);
  const path = `${driver.id}/${kind}-${randomUUID()}.${ext}`;
  const { uploadUrl } = await createSignedUpload(RIDER_DOCUMENTS_BUCKET, path);
  return { uploadUrl, path };
}

/** Step 2: record the document once the file is really in storage. */
export async function finishDocumentUpload(userId: string, kind: string, path: string, requestId: string): Promise<void> {
  if (!isDocumentKind(kind)) throw ValidationError("document.kind_invalid", "Choose which document this is.");
  const driver = await myDriver(userId);
  // The path must be one we would have issued for this rider and kind.
  const pattern = new RegExp(`^${driver.id}/${kind}-[0-9a-f-]{36}\\.(jpg|png|webp|pdf)$`);
  if (!pattern.test(path)) throw ForbiddenError("document.path_invalid");
  await withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    const object = await storedObject(tx, RIDER_DOCUMENTS_BUCKET, path);
    if (!object) throw ConflictError("document.not_uploaded", "The upload didn't finish. Please try again.");
    if (object.size > MAX_BYTES || !EXTENSION[object.mimeType]) throw ValidationError("document.type_invalid", "Upload a photo (JPG or PNG) or a PDF under 5 MB.");
    const [already] = await tx`select 1 from fleet.driver_documents where storage_path = ${path}`;
    if (already) return;
    // A new upload replaces an earlier one of the same kind that hasn't been approved.
    await tx`
      update fleet.driver_documents set status = 'expired'
      where driver_id = ${driver.id} and kind = ${kind} and status = 'submitted'`;
    const [doc] = await tx<{ id: string }[]>`
      insert into fleet.driver_documents (driver_id, kind, storage_path, mime_type, status)
      values (${driver.id}, ${kind}, ${path}, ${object.mimeType}, 'submitted') returning id`;
    await recordAudit(tx, { actorId: userId, organizationId: null, action: "rider.document_uploaded", resourceType: "driver_document", resourceId: doc!.id, after: { kind } });
    await emitEvent(tx, { type: "rider.document_uploaded", aggregateType: "driver", aggregateId: driver.id, organizationId: null, payload: { kind } });
  });
}


const PHOTO_EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** A rider's face photo is public on their customer-facing profile, separate from private ID documents. */
export async function startRiderPhotoUpload(userId: string, mimeType: string, size: number): Promise<{ uploadUrl: string; path: string }> {
  const ext = PHOTO_EXTENSIONS[mimeType];
  if (!ext) throw ValidationError("rider.photo_type", "Upload a JPG, PNG or WebP photo.");
  if (!Number.isFinite(size) || size <= 0 || size > MAX_BYTES) throw ValidationError("rider.photo_size", "Your photo must be 5 MB or smaller.");
  const driver = await myDriver(userId);
  const path = `${driver.id}/profile-${randomUUID()}.${ext}`;
  const { uploadUrl } = await createSignedUpload(RIDER_PHOTOS_BUCKET, path);
  return { uploadUrl, path };
}

/** Save a completed photo upload as the rider's current public profile photo. */
export async function finishRiderPhotoUpload(userId: string, path: string, requestId: string): Promise<void> {
  const driver = await myDriver(userId);
  const pattern = new RegExp(`^${driver.id}/profile-[0-9a-f-]{36}\\.(jpg|png|webp)import "server-only";
import { randomUUID } from "node:crypto";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { createSignedDownload, createSignedUpload, publicObjectUrl, RIDER_DOCUMENTS_BUCKET, RIDER_PHOTOS_BUCKET, storedObject } from "@/platform/storage";

/**
 * Rider documents: riders upload photos or PDFs of their papers; staff view
 * them with short-lived links and approve or reject each one.
 */
export const DOCUMENT_KINDS = {
  photo: { label: "A clear photo of your face", required: true },
  government_id: { label: "ID card or NIN slip", required: true },
  drivers_license: { label: "Rider's permit or driver's licence", required: true },
  vehicle_registration: { label: "Motorcycle papers", required: true },
  guarantor_form: { label: "Guarantor form (optional)", required: false },
} as const;
export type DocumentKind = keyof typeof DOCUMENT_KINDS;
export const isDocumentKind = (k: string): k is DocumentKind => k in DOCUMENT_KINDS;

const MAX_BYTES = 5 * 1024 * 1024;
const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

async function myDriver(userId: string): Promise<{ id: string; status: string }> {
  const [d] = await db()<{ id: string; status: string }[]>`select id, status from fleet.drivers where user_id = ${userId}`;
  if (!d) throw ForbiddenError("rider.not_a_rider");
  if (d.status === "offboarded" || d.status === "suspended") throw ForbiddenError("rider.inactive");
  return d;
}

/** Step 1: a one-time upload link into the rider's own folder. */
export async function startDocumentUpload(userId: string, kind: string, mimeType: string, size: number): Promise<{ uploadUrl: string; path: string }> {
  if (!isDocumentKind(kind)) throw ValidationError("document.kind_invalid", "Choose which document this is.");
  const ext = EXTENSION[mimeType];
  if (!ext) throw ValidationError("document.type_invalid", "Upload a photo (JPG or PNG) or a PDF.");
  if (!Number.isFinite(size) || size <= 0 || size > MAX_BYTES) throw ValidationError("document.too_large", "That file is too big. The limit is 5 MB.");
  const driver = await myDriver(userId);
  const path = `${driver.id}/${kind}-${randomUUID()}.${ext}`;
  const { uploadUrl } = await createSignedUpload(RIDER_DOCUMENTS_BUCKET, path);
  return { uploadUrl, path };
}

/** Step 2: record the document once the file is really in storage. */
export async function finishDocumentUpload(userId: string, kind: string, path: string, requestId: string): Promise<void> {
  if (!isDocumentKind(kind)) throw ValidationError("document.kind_invalid", "Choose which document this is.");
  const driver = await myDriver(userId);
  // The path must be one we would have issued for this rider and kind.
  const pattern = new RegExp(`^${driver.id}/${kind}-[0-9a-f-]{36}\\.(jpg|png|webp|pdf)$`);
  if (!pattern.test(path)) throw ForbiddenError("document.path_invalid");
  await withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    const object = await storedObject(tx, RIDER_DOCUMENTS_BUCKET, path);
    if (!object) throw ConflictError("document.not_uploaded", "The upload didn't finish. Please try again.");
    if (object.size > MAX_BYTES || !EXTENSION[object.mimeType]) throw ValidationError("document.type_invalid", "Upload a photo (JPG or PNG) or a PDF under 5 MB.");
    const [already] = await tx`select 1 from fleet.driver_documents where storage_path = ${path}`;
    if (already) return;
    // A new upload replaces an earlier one of the same kind that hasn't been approved.
    await tx`
      update fleet.driver_documents set status = 'expired'
      where driver_id = ${driver.id} and kind = ${kind} and status = 'submitted'`;
    const [doc] = await tx<{ id: string }[]>`
      insert into fleet.driver_documents (driver_id, kind, storage_path, mime_type, status)
      values (${driver.id}, ${kind}, ${path}, ${object.mimeType}, 'submitted') returning id`;
    await recordAudit(tx, { actorId: userId, organizationId: null, action: "rider.document_uploaded", resourceType: "driver_document", resourceId: doc!.id, after: { kind } });
    await emitEvent(tx, { type: "rider.document_uploaded", aggregateType: "driver", aggregateId: driver.id, organizationId: null, payload: { kind } });
  });
}

);
  if (!pattern.test(path)) throw ForbiddenError("rider.photo_path_invalid");
  await withTransaction({ actorId: userId, actorType: "driver", requestId }, async (tx) => {
    const object = await storedObject(tx, RIDER_PHOTOS_BUCKET, path);
    if (!object || object.size <= 0 || object.size > MAX_BYTES || !PHOTO_EXTENSIONS[object.mimeType]) {
      throw ConflictError("rider.photo_upload_incomplete", "The photo upload didn't finish. Please try again.");
    }
    await tx`update fleet.drivers set profile_photo_path = ${path} where id = ${driver.id}`;
    await recordAudit(tx, { actorId: userId, organizationId: null, action: "rider.profile_photo_updated", resourceType: "driver", resourceId: driver.id });
  });
}

/** Resolve the current photo for a public profile. */
export async function riderPhotoUrl(path: string | null): Promise<string | null> {
  return path ? publicObjectUrl(RIDER_PHOTOS_BUCKET, path) : null;
}

export type DocumentStatus = { kind: DocumentKind; label: string; required: boolean; status: "missing" | "submitted" | "approved" | "rejected"; rejectionReason: string | null };

/** The rider's checklist: latest document of each kind. */
export async function myDocuments(userId: string): Promise<DocumentStatus[]> {
  const [d] = await db()<{ id: string }[]>`select id from fleet.drivers where user_id = ${userId}`;
  if (!d) return [];
  const rows = await db()<{ kind: string; status: string; rejection_reason: string | null }[]>`
    select distinct on (kind) kind, status, rejection_reason from fleet.driver_documents
    where driver_id = ${d.id} and status <> 'expired' order by kind, submitted_at desc`;
  return (Object.keys(DOCUMENT_KINDS) as DocumentKind[]).map((kind) => {
    const r = rows.find((x) => x.kind === kind);
    return {
      kind,
      label: DOCUMENT_KINDS[kind].label,
      required: DOCUMENT_KINDS[kind].required,
      status: (r?.status as DocumentStatus["status"]) ?? "missing",
      rejectionReason: r?.rejection_reason ?? null,
    };
  });
}

// ------------------------------------------------------------------- staff

export type RiderDocumentForReview = { id: string; kind: DocumentKind; label: string; status: string; submittedAt: Date; rejectionReason: string | null };

export async function listRiderDocuments(actor: Actor, driverIds: string[]): Promise<Record<string, RiderDocumentForReview[]>> {
  const scope = platformCityScope(actor, "platform.drivers.view_documents");
  if (scope === "none" || driverIds.length === 0) return {};
  const sql = db();
  const rows = await sql<{ id: string; driver_id: string; kind: DocumentKind; status: string; submitted_at: Date; rejection_reason: string | null }[]>`
    select distinct on (dd.driver_id, dd.kind) dd.id, dd.driver_id, dd.kind, dd.status, dd.submitted_at, dd.rejection_reason
    from fleet.driver_documents dd join fleet.drivers d on d.id = dd.driver_id
    where dd.driver_id = any(${sql.array(driverIds)}::uuid[]) and dd.status <> 'expired'
      and (${scope === "all"} or d.home_city_id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[]))
    order by dd.driver_id, dd.kind, dd.submitted_at desc`;
  const out: Record<string, RiderDocumentForReview[]> = {};
  for (const r of rows) {
    (out[r.driver_id] ??= []).push({ id: r.id, kind: r.kind, label: DOCUMENT_KINDS[r.kind]?.label ?? r.kind, status: r.status, submittedAt: r.submitted_at, rejectionReason: r.rejection_reason });
  }
  return out;
}

async function docCity(documentId: string): Promise<{ path: string; cityId: string; driverId: string; status: string }> {
  const [row] = await db()<{ path: string; city_id: string; driver_id: string; status: string }[]>`
    select dd.storage_path as path, d.home_city_id as city_id, d.id as driver_id, dd.status
    from fleet.driver_documents dd join fleet.drivers d on d.id = dd.driver_id where dd.id = ${documentId}`;
  if (!row) throw NotFoundError("document");
  return { path: row.path, cityId: row.city_id, driverId: row.driver_id, status: row.status };
}

/** A 5-minute private link for staff to look at a document. Viewing is audited. */
export async function documentViewUrl(actor: Actor, documentId: string, requestId: string): Promise<string> {
  const doc = await docCity(documentId);
  authorize(actor, "platform.drivers.view_documents", { cityId: doc.cityId });
  const url = await createSignedDownload(RIDER_DOCUMENTS_BUCKET, doc.path, 300);
  if (!url) throw NotFoundError("document");
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    await recordAudit(tx, { actorId: actor.userId, organizationId: null, action: "rider.document_viewed", resourceType: "driver_document", resourceId: documentId });
  });
  return url;
}

export async function reviewDocument(actor: Actor, documentId: string, decision: "approve" | "reject", reason: string | null, requestId: string): Promise<void> {
  const doc = await docCity(documentId);
  authorize(actor, "platform.drivers.verify", { cityId: doc.cityId });
  const why = reason?.trim() || null;
  if (decision === "reject" && (!why || why.length < 3)) {
    throw ValidationError("document.reason_required", "Tell the rider what's wrong so they can upload it again.", [{ field: "reason", issue: "Required." }]);
  }
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [row] = await tx<{ status: string }[]>`select status from fleet.driver_documents where id = ${documentId} for update`;
    if (row?.status !== "submitted") throw ConflictError("document.already_reviewed", "This document has already been checked.");
    await tx`
      update fleet.driver_documents
      set status = ${decision === "approve" ? "approved" : "rejected"}, reviewed_by = ${actor.userId}, reviewed_at = now(),
          rejection_reason = ${decision === "reject" ? why : null}
      where id = ${documentId}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: null, action: `rider.document_${decision === "approve" ? "approved" : "rejected"}`, resourceType: "driver_document", resourceId: documentId, reason: why });
  });
}
