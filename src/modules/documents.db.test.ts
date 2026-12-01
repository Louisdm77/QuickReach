import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/**
 * Rider document uploads against a real database. Supabase Storage itself is
 * replaced by a stand-in (the test database has no storage service).
 * Skipped without TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

const uploaded = new Map<string, { size: number; mimeType: string }>();
vi.mock("@/platform/storage", () => ({
  RIDER_DOCUMENTS_BUCKET: "rider-documents",
  RIDER_PHOTOS_BUCKET: "rider-photos",
  publicObjectUrl: async (_bucket: string, path: string) => "https://storage.test/public/" + path,
  createSignedUpload: async (_bucket: string, path: string) => ({ uploadUrl: `https://storage.test/upload/${path}?token=t` }),
  createSignedDownload: async (_bucket: string, path: string) => `https://storage.test/view/${path}?token=v`,
  storedObject: async (_sql: unknown, _bucket: string, path: string) => uploaded.get(path) ?? null,
}));

describe.skipIf(!url)("rider documents (database)", () => {
  let fleet: typeof import("@/modules/fleet/server");
  let sql: import("@/platform/db").Sql;
  let riderUser = "";
  let otherUser = "";
  let driverId = "";
  const admin: Actor = { userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };

  const newRider = async () => {
    const id = crypto.randomUUID();
    await sql`insert into auth.users (id, email, email_confirmed_at) values (${id}, ${`doc-${id.slice(0, 8)}@example.com`}, now())`;
    const [city] = await sql<{ id: string }[]>`select id from geo.cities where slug = 'ibadan'`;
    await fleet.applyAsRider(id, { phone: `+23481${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, cityId: city!.id, vehicleType: "motorcycle", plateNumber: `DOC${id.slice(0, 5).toUpperCase()}`, make: null, model: null, color: null }, "req");
    return id;
  };

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    fleet = await import("@/modules/fleet/server");
    sql = (await import("@/platform/db")).db();
    const seeded = await sql`select 1 from org.organizations where slug = 'amala-spot'`;
    if (seeded.length === 0) await sql`select tests.seed()`;
    riderUser = await newRider();
    otherUser = await newRider();
    const [d] = await sql<{ id: string }[]>`select id from fleet.drivers where user_id = ${riderUser}`;
    driverId = d!.id;
  });

  it("checks the file type and size before giving an upload link", async () => {
    await expect(fleet.startDocumentUpload(riderUser, "government_id", "application/zip", 1000)).rejects.toThrow(/photo/);
    await expect(fleet.startDocumentUpload(riderUser, "government_id", "image/jpeg", 6 * 1024 * 1024)).rejects.toThrow(/too big/);
    await expect(fleet.startDocumentUpload(riderUser, "passport_selfie", "image/jpeg", 1000)).rejects.toThrow(/which document/);
    const nobody = crypto.randomUUID();
    await expect(fleet.startDocumentUpload(nobody, "photo", "image/jpeg", 1000)).rejects.toThrow();
    const { path } = await fleet.startDocumentUpload(riderUser, "government_id", "image/jpeg", 120_000);
    expect(path.startsWith(`${driverId}/government_id-`)).toBe(true);
  });

  it("stores a rider profile photo only after the upload reaches storage", async () => {
    await expect(fleet.startRiderPhotoUpload(riderUser, "application/pdf", 1000)).rejects.toThrow(/JPG/);
    const photo = await fleet.startRiderPhotoUpload(riderUser, "image/jpeg", 80_000);
    expect(photo.path.startsWith(driverId + "/profile-")).toBe(true);
    uploaded.set(photo.path, { size: 80_000, mimeType: "image/jpeg" });
    await fleet.finishRiderPhotoUpload(riderUser, photo.path, "req");
    const [saved] = await sql<{ profile_photo_path: string | null }[]>`select profile_photo_path from fleet.drivers where id = ${driverId}`;
    expect(saved?.profile_photo_path).toBe(photo.path);
  });
  it("records a document only once the file has really arrived, in the rider's own folder", async () => {
    const { path } = await fleet.startDocumentUpload(riderUser, "government_id", "image/jpeg", 120_000);
    await expect(fleet.finishDocumentUpload(riderUser, "government_id", path, "req")).rejects.toThrow(/didn't finish/);
    uploaded.set(path, { size: 120_000, mimeType: "image/jpeg" });
    await fleet.finishDocumentUpload(riderUser, "government_id", path, "req");
    await fleet.finishDocumentUpload(riderUser, "government_id", path, "req"); // repeat is harmless
    await expect(fleet.finishDocumentUpload(otherUser, "government_id", path, "req")).rejects.toThrow(); // someone else's file
    const docs = await fleet.myDocuments(riderUser);
    expect(docs.find((d) => d.kind === "government_id")?.status).toBe("submitted");
    expect(docs.find((d) => d.kind === "photo")?.status).toBe("missing");

    // A new upload replaces the one waiting to be checked.
    const second = await fleet.startDocumentUpload(riderUser, "government_id", "image/png", 90_000);
    uploaded.set(second.path, { size: 90_000, mimeType: "image/png" });
    await fleet.finishDocumentUpload(riderUser, "government_id", second.path, "req");
    const [{ n } = { n: 0 }] = await sql<{ n: number }[]>`
      select count(*)::int as n from fleet.driver_documents where driver_id = ${driverId} and kind = 'government_id' and status = 'submitted'`;
    expect(n).toBe(1);
  });

  it("lets staff view (audited) and approve or reject with a reason the rider sees", async () => {
    const list = await fleet.listRiderDocuments(admin, [driverId]);
    const doc = list[driverId]?.find((d) => d.kind === "government_id");
    expect(doc?.status).toBe("submitted");
    expect(await fleet.documentViewUrl(admin, doc!.id, "req")).toContain("storage.test/view/");
    const [audit] = await sql`select 1 from platform.audit_log where action = 'rider.document_viewed' and resource_id = ${doc!.id}`;
    expect(audit).toBeTruthy();

    const rider: Actor = { userId: riderUser, platformRoles: [], memberships: [], driverId, customerId: null, mfaVerifiedAt: null };
    await expect(fleet.documentViewUrl(rider, doc!.id, "req")).rejects.toThrow();
    await expect(fleet.reviewDocument(admin, doc!.id, "reject", "", "req")).rejects.toThrow(/what's wrong/);
    await fleet.reviewDocument(admin, doc!.id, "reject", "Photo is blurry, please retake", "req");
    await expect(fleet.reviewDocument(admin, doc!.id, "approve", null, "req")).rejects.toThrow(/already been checked/);
    const mine = await fleet.myDocuments(riderUser);
    expect(mine.find((d) => d.kind === "government_id")).toMatchObject({ status: "rejected", rejectionReason: "Photo is blurry, please retake" });
  });
});
