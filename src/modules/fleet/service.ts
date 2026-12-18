import "server-only";
import { assertCanBecome } from "@/modules/identity/server";
import { type Actor, platformCityScope } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { normalizePhone } from "@/platform/phone";
import { riderPhotoUrl } from "./documents";
import type { RiderApplicationInput, VehicleType } from "./validation";

/**
 * Rider applications and their review. A rider can only go online once a
 * Dehlivar staff member has approved them.
 */

/** Vehicle types switched on for new riders (feature flags "fleet.vehicle.<type>"). */
export async function enabledVehicleTypes(): Promise<VehicleType[]> {
  const rows = await db()<{ key: string }[]>`
    select key from platform.feature_flags where key like 'fleet.vehicle.%' and enabled order by key`;
  return rows.map((r) => r.key.replace("fleet.vehicle.", "") as VehicleType);
}

export type RiderProfile = {
  id: string;
  status: string;
  reviewNote: string | null;
  city: string;
  phone: string | null;
  photoUrl: string | null;
  vehicle: { type: string; plateNumber: string | null; make: string | null; model: string | null; color: string | null } | null;
};

export async function getMyRiderProfile(userId: string): Promise<RiderProfile | null> {
  const [row] = await db()<(Omit<RiderProfile, "vehicle" | "photoUrl"> & { photo_path: string | null; v_type: string | null; plate: string | null; make: string | null; model: string | null; color: string | null })[]>`
    select d.id, d.status, d.review_note as "reviewNote", c.name as city, d.contact_phone_e164 as phone,
           d.profile_photo_path as photo_path, v.type as v_type, v.plate_number::text as plate, v.make, v.model, v.color
    from fleet.drivers d
    join geo.cities c on c.id = d.home_city_id
    left join fleet.driver_vehicles dv on dv.driver_id = d.id and dv.ended_at is null
    left join fleet.vehicles v on v.id = dv.vehicle_id
    where d.user_id = ${userId}`;
  if (!row) return null;
  const { v_type, plate, make, model, color, photo_path, ...rest } = row;
  return { ...rest, photoUrl: await riderPhotoUrl(photo_path), vehicle: v_type ? { type: v_type, plateNumber: plate, make, model, color } : null };
}

export async function applyAsRider(userId: string, input: RiderApplicationInput, requestId: string): Promise<void> {
  if (!(await enabledVehicleTypes()).includes(input.vehicleType)) {
    throw ValidationError("rider.vehicle_type_closed", "We are not taking riders with that vehicle type yet.", [{ field: "vehicleType", issue: "Not open yet." }]);
  }

  await withTransaction({ actorId: userId, actorType: "user", requestId }, async (tx) => {
    await assertCanBecome(tx, userId, "rider");
    const [city] = await tx`
      select 1 from geo.cities c join geo.regions r on r.id = c.region_id join geo.countries co on co.code = r.country_code
      where c.id = ${input.cityId} and co.is_active`;
    if (!city) throw ValidationError("rider.city_unavailable", "Dehlivar isn't taking riders in that city yet.");

    const [existing] = await tx<{ id: string; status: string }[]>`select id, status from fleet.drivers where user_id = ${userId} for update`;
    if (existing && existing.status !== "rejected") {
      throw ConflictError("rider.already_applied", existing.status === "active" ? "You are already an approved rider." : "Your application is already being reviewed.");
    }

    const [plateOwner] = await tx<{ driver_user: string | null }[]>`
      select d.user_id as driver_user from fleet.vehicles v
      left join fleet.driver_vehicles dv on dv.vehicle_id = v.id and dv.ended_at is null
      left join fleet.drivers d on d.id = dv.driver_id
      where v.plate_number = ${input.plateNumber}`;
    if (plateOwner && plateOwner.driver_user !== userId) {
      throw ConflictError("rider.plate_in_use", "That plate number is already registered to another rider. Contact Dehlivar if this is your vehicle.");
    }

    let driverId: string;
    if (existing) {
      // Re-applying after a rejection: back into the review queue with the new details.
      driverId = existing.id;
      await tx`
        update fleet.drivers
        set status = 'pending_verification', home_city_id = ${input.cityId}, contact_phone_e164 = ${input.phone},
            submitted_at = now(), review_note = null, reviewed_at = null
        where id = ${driverId}`;
      await tx`update fleet.driver_vehicles set ended_at = now() where driver_id = ${driverId} and ended_at is null`;
    } else {
      const [driver] = await tx<{ id: string }[]>`
        insert into fleet.drivers (user_id, home_city_id, status, contact_phone_e164, submitted_at)
        values (${userId}, ${input.cityId}, 'pending_verification', ${input.phone}, now())
        returning id`;
      driverId = driver!.id;
    }

    const [vehicle] = await tx<{ id: string }[]>`
      insert into fleet.vehicles (type, plate_number, make, model, color)
      values (${input.vehicleType}, ${input.plateNumber}, ${input.make}, ${input.model}, ${input.color})
      on conflict (plate_number) do update set type = excluded.type, make = excluded.make, model = excluded.model, color = excluded.color
      returning id`;
    await tx`insert into fleet.driver_vehicles (driver_id, vehicle_id) values (${driverId}, ${vehicle!.id})`;

    await recordAudit(tx, { actorId: userId, organizationId: null, action: "rider.applied", resourceType: "driver", resourceId: driverId, after: { vehicleType: input.vehicleType } });
    await emitEvent(tx, { type: "rider.applied", aggregateType: "driver", aggregateId: driverId, organizationId: null });
  });
}

export type RiderApplication = {
  id: string;
  status: string;
  name: string;
  email: string | null;
  phone: string | null;
  city: string;
  cityId: string;
  vehicleType: string | null;
  plateNumber: string | null;
  vehicleDescription: string | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  photoUrl: string | null;
};

export async function listRiderApplications(actor: Actor, status: "pending_verification" | "reviewed" | "paused", search?: string | null): Promise<RiderApplication[]> {
  const scope = platformCityScope(actor, "platform.drivers.verify");
  if (scope === "none") throw ForbiddenError("rider.review_forbidden");
  const all = scope === "all";
  const sql = db();
  const q = search?.trim().slice(0, 80) || null;
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const digits = q ? q.replace(/[\s()+-]/g, "").replace(/^(234|0)/, "") : "";
  const phoneLike = /^\d{4,}$/.test(digits) ? `%${digits}%` : null;
  const rows = await sql<(Omit<RiderApplication, "photoUrl"> & { photo_path: string | null })[]>`
    select d.id, d.status, u.display_name as name, u.email::text as email, d.contact_phone_e164 as phone,
           d.profile_photo_path as photo_path, c.name as city, c.id as "cityId", v.type as "vehicleType", v.plate_number::text as "plateNumber",
           nullif(concat_ws(' ', v.color, v.make, v.model), '') as "vehicleDescription",
           d.submitted_at as "submittedAt", d.reviewed_at as "reviewedAt", d.review_note as "reviewNote"
    from fleet.drivers d
    join identity.users u on u.id = d.user_id
    join geo.cities c on c.id = d.home_city_id
    left join fleet.driver_vehicles dv on dv.driver_id = d.id and dv.ended_at is null
    left join fleet.vehicles v on v.id = dv.vehicle_id
    where d.is_demo = false
      and ${status === "pending_verification" ? sql`d.status = 'pending_verification'` : status === "paused" ? sql`d.status = 'suspended'` : sql`d.status in ('active', 'rejected') and d.reviewed_at is not null`}
      and (${q}::text is null or u.display_name ilike ${like} or u.email::text ilike ${like} or d.contact_phone_e164 like ${phoneLike} or v.plate_number::text ilike ${like})
      and (${all} or d.home_city_id = any(${sql.array(all ? [] : scope)}::uuid[]))
    order by ${status === "pending_verification" ? sql`d.submitted_at asc` : sql`d.reviewed_at desc`}
    limit 100`;
  return Promise.all(rows.map(async ({ photo_path, ...row }) => ({ ...row, photoUrl: await riderPhotoUrl(photo_path) })));
}

export async function reviewRider(
  actor: Actor,
  driverId: string,
  decision: { decision: "approve" | "reject"; note: string | null; checkedInPerson: boolean },
  requestId: string,
): Promise<void> {
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [driver] = await tx<{ id: string; status: string; home_city_id: string; profile_photo_path: string | null }[]>`
      select id, status, home_city_id, profile_photo_path from fleet.drivers where id = ${driverId} for update`;
    if (!driver) throw NotFoundError("driver");

    const scope = platformCityScope(actor, "platform.drivers.verify");
    if (scope === "none" || (scope !== "all" && !scope.includes(driver.home_city_id))) {
      throw ForbiddenError("rider.review_forbidden", { driverId });
    }
    if (driver.status !== "pending_verification") throw ConflictError("rider.already_reviewed", "This rider has already been reviewed.");

    if (decision.decision === "approve") {
      if (!decision.checkedInPerson) throw ValidationError("rider.checks_required", "Confirm the ID and vehicle checks first.");
      if (!driver.profile_photo_path) throw ValidationError("rider.photo_required", "The rider must upload a profile photo before approval.");
      await tx`
        update fleet.drivers
        set status = 'active', verified_at = now(), verified_by = ${actor.userId}, reviewed_at = now(), review_note = ${decision.note}
        where id = ${driverId}`;
      await tx`
        update fleet.vehicles v set status = 'active'
        from fleet.driver_vehicles dv where dv.vehicle_id = v.id and dv.driver_id = ${driverId} and dv.ended_at is null`;
      await tx`
        insert into fleet.driver_availability (driver_id, state, city_id) values (${driverId}, 'offline', ${driver.home_city_id})
        on conflict (driver_id) do nothing`;
    } else {
      await tx`
        update fleet.drivers set status = 'rejected', reviewed_at = now(), review_note = ${decision.note}
        where id = ${driverId}`;
    }
    const action = decision.decision === "approve" ? "rider.approved" : "rider.rejected";
    await recordAudit(tx, {
      actorId: actor.userId,
      organizationId: null,
      action,
      resourceType: "driver",
      resourceId: driverId,
      reason: decision.note,
      after: { checkedInPerson: decision.checkedInPerson },
    });
    await emitEvent(tx, { type: action, aggregateType: "driver", aggregateId: driverId, organizationId: null });
  });
}

/** A rider changes the phone number businesses and customers call them on. */
export async function updateMyRiderPhone(userId: string, phoneInput: string, requestId: string): Promise<void> {
  const phone = normalizePhone(phoneInput);
  if (!phone) throw ValidationError("rider.phone", "Enter a valid Nigerian phone number, for example 0803 123 4567.", [{ field: "phone", issue: "Not a valid phone number." }]);
  await withTransaction({ actorId: userId, actorType: "driver", requestId }, async (tx) => {
    const [d] = await tx<{ id: string; phone: string | null }[]>`select id, contact_phone_e164 as phone from fleet.drivers where user_id = ${userId} for update`;
    if (!d) throw NotFoundError("rider");
    await tx`update fleet.drivers set contact_phone_e164 = ${phone} where id = ${d.id}`;
    await recordAudit(tx, { actorId: userId, organizationId: null, action: "rider.phone_updated", resourceType: "driver", resourceId: d.id, before: { phone: d.phone }, after: { phone } });
  });
}


export type PublicRiderProfile = {
  id: string;
  name: string;
  city: string;
  vehicle: string | null;
  deliveries: number;
  ratingAverage: number | null;
  ratingCount: number;
  reviews: { rating: number; comment: string; at: Date }[];
  photoUrl: string | null;
};

/** Public reputation profile. Only active riders and published, non-empty reviews are exposed. */
export async function getPublicRiderProfile(driverId: string): Promise<PublicRiderProfile | null> {
  const sql = db();
  const [rider] = await sql<{ id: string; name: string; city: string; vehicle: string | null; deliveries: number; photo_path: string | null }[]>`
    select d.id, u.display_name as name, c.name as city, d.profile_photo_path as photo_path,
           nullif(concat_ws(' ', v.color, v.make, v.model, v.type), '') as vehicle,
           (select count(*)::int from logistics.deliveries x
            where x.assigned_driver_id = d.id and x.status = 'delivered') as deliveries
    from fleet.drivers d
    join identity.users u on u.id = d.user_id
    join geo.cities c on c.id = d.home_city_id
    left join fleet.driver_vehicles dv on dv.driver_id = d.id and dv.ended_at is null
    left join fleet.vehicles v on v.id = dv.vehicle_id
    where d.id = ${driverId} and d.status = 'active' and d.is_demo = false
    limit 1
  `;
  if (!rider) return null;
  const [summary, reviews] = await Promise.all([
    sql<{ average: number | null; count: number }[]>`
      select round(avg(rating)::numeric, 1)::float8 as average, count(*)::int as count
      from engagement.reviews where driver_id = ${driverId} and target = 'driver' and status = 'published'
    `,
    sql<{ rating: number; comment: string; at: Date }[]>`
      select rating, comment, created_at as at
      from engagement.reviews
      where driver_id = ${driverId} and target = 'driver' and status = 'published'
        and comment is not null and length(trim(comment)) > 0
      order by created_at desc limit 20
    `,
  ]);
  return { id: rider.id, name: rider.name, city: rider.city, vehicle: rider.vehicle, deliveries: rider.deliveries, photoUrl: await riderPhotoUrl(rider.photo_path), ratingAverage: summary[0]?.average ?? null, ratingCount: summary[0]?.count ?? 0, reviews };
}
