import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { AppError, ValidationError } from "@/platform/errors";

/**
 * A customer's home address: where shop orders are delivered and where
 * packages are collected from, unless they change it for one order. Shown on
 * their home page.
 */
export type HomeAddress = { line1: string; area: string | null; landmark: string | null; latitude: number; longitude: number; accuracyM: number | null; city: string };

function requireCustomer(actor: Actor): string {
  if (!actor.customerId) throw new AppError("forbidden", "address.not_customer", "Sign in with a customer account.");
  return actor.customerId;
}

export async function getMyAddress(actor: Actor): Promise<HomeAddress | null> {
  authorize(actor, "customer.addresses.manage");
  const customerId = requireCustomer(actor);
  const [row] = await db()<{ line1: string; area: string | null; landmark: string | null; lat: number; lng: number; accuracy: number | null; city: string }[]>`
    select a.line1, a.area, a.landmark, extensions.st_y(l.point) as lat, extensions.st_x(l.point) as lng, l.accuracy_m as accuracy, c.name as city
    from identity.customers cu
    join geo.addresses a on a.id = cu.default_address_id and a.archived_at is null
    join geo.cities c on c.id = a.city_id
    join lateral (select * from geo.locations l where l.address_id = a.id order by l.captured_at desc limit 1) l on true
    where cu.id = ${customerId}`;
  return row ? { line1: row.line1, area: row.area, landmark: row.landmark, latitude: row.lat, longitude: row.lng, accuracyM: row.accuracy, city: row.city } : null;
}

export async function saveMyAddress(
  actor: Actor,
  input: { line1: string; area: string | null; landmark: string | null; latitude: number; longitude: number; accuracyM: number | null },
  requestId: string,
): Promise<void> {
  authorize(actor, "customer.addresses.manage");
  const customerId = requireCustomer(actor);
  const line1 = input.line1.trim();
  if (line1.length < 3 || line1.length > 300) throw ValidationError("address.line1", "Enter your address.", [{ field: "line1", issue: "Enter your address." }]);
  if (!Number.isFinite(input.latitude) || !Number.isFinite(input.longitude) || Math.abs(input.latitude) > 90 || Math.abs(input.longitude) > 180) {
    throw ValidationError("address.pin", "Set your location on the map.", [{ field: "latitude", issue: "Set your location on the map." }]);
  }
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const point = tx`extensions.st_setsrid(extensions.st_makepoint(${input.longitude}, ${input.latitude}), 4326)`;
    // The city whose delivery area covers the pin (else the nearest city, so people outside the area can still save it).
    const [city] = await tx<{ id: string }[]>`
      select c.id from geo.cities c
      left join geo.service_areas s on s.city_id = c.id and s.is_active and extensions.st_covers(s.boundary, ${point})
      order by (s.id is not null) desc, extensions.st_distance(c.center::extensions.geography, ${point}::extensions.geography)
      limit 1`;
    if (!city) throw new AppError("internal", "address.no_city", "We couldn't place that address. Please try again.");
    const [old] = await tx<{ id: string | null }[]>`select default_address_id as id from identity.customers where id = ${customerId} for update`;
    const [address] = await tx<{ id: string }[]>`
      insert into geo.addresses (owner_user_id, label, line1, area, landmark, city_id)
      values (${actor.userId}, 'Home', ${line1}, ${input.area?.trim() || null}, ${input.landmark?.trim() || null}, ${city.id})
      returning id`;
    await tx`
      insert into geo.locations (address_id, point, source, accuracy_m, verification, captured_by)
      values (${address!.id}, ${point}, ${input.accuracyM !== null ? "gps" : "map_pin"}, ${input.accuracyM}, 'customer_confirmed', ${actor.userId})`;
    await tx`update identity.customers set default_address_id = ${address!.id} where id = ${customerId}`;
    if (old?.id) await tx`update geo.addresses set archived_at = now() where id = ${old.id} and owner_user_id = ${actor.userId}`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: null, action: "address.home_saved", resourceType: "address", resourceId: address!.id });
  });
}
