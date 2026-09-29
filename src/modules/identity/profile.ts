import "server-only";
import { withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ConflictError, ValidationError } from "@/platform/errors";
import { normalizePhone } from "@/platform/phone";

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
    if (taken) throw ConflictError("profile.phone_taken", "That phone number is already on another QuickReach account.");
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
