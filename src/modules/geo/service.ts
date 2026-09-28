import "server-only";
import { type Actor, authorize, platformCityScope } from "@/modules/access";
import { db, withTransaction } from "@/platform/db";
import { recordAudit } from "@/platform/events";
import { ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";

export type CityOption = {
  id: string;
  name: string;
  region: string;
  status: string;
  center: { latitude: number; longitude: number };
  /** The main delivery area as a circle, once operations has set one. */
  deliveryArea: { latitude: number; longitude: number; radiusKm: number } | null;
};

/** Cities people can register in: every city in an active country, launched or not. */
export async function listCities(): Promise<CityOption[]> {
  const rows = await db()<{ id: string; name: string; region: string; status: string; lat: number; lng: number; area_lat: number | null; area_lng: number | null; radius_m: number | null }[]>`
    select c.id, c.name, r.name as region, c.status,
           extensions.st_y(c.center) as lat, extensions.st_x(c.center) as lng,
           extensions.st_y(extensions.st_centroid(sa.boundary)) as area_lat,
           extensions.st_x(extensions.st_centroid(sa.boundary)) as area_lng,
           extensions.st_distance(extensions.st_centroid(sa.boundary)::extensions.geography,
                                  extensions.st_boundary(sa.boundary)::extensions.geography) as radius_m
    from geo.cities c
    join geo.regions r on r.id = c.region_id
    join geo.countries co on co.code = r.country_code
    left join lateral (
      select boundary from geo.service_areas s where s.city_id = c.id and s.is_active order by s.created_at limit 1
    ) sa on true
    where co.is_active
    order by c.name`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    region: r.region,
    status: r.status,
    center: { latitude: r.lat, longitude: r.lng },
    deliveryArea:
      r.area_lat !== null && r.area_lng !== null && r.radius_m !== null
        ? { latitude: r.area_lat, longitude: r.area_lng, radiusKm: Math.round(r.radius_m / 100) / 10 }
        : null,
  }));
}

// ------------------------------------------------------------ admin: cities

export type CityAdmin = {
  id: string;
  slug: string;
  name: string;
  region: string;
  status: string;
  timeZone: string;
  center: { latitude: number; longitude: number };
  deliveryArea: { id: string; radiusKm: number; center: { latitude: number; longitude: number } } | null;
};

export async function listCitiesForAdmin(actor: Actor): Promise<CityAdmin[]> {
  const scope = platformCityScope(actor, "pricing.view");
  if (scope === "none") throw ForbiddenError("geo.admin_forbidden");
  const sql = db();
  const rows = await sql<(Omit<CityAdmin, "center" | "deliveryArea"> & { lat: number; lng: number; area_id: string | null; area_lat: number | null; area_lng: number | null; radius_m: number | null })[]>`
    select c.id, c.slug, c.name, r.name as region, c.status, c.time_zone as "timeZone",
           extensions.st_y(c.center) as lat, extensions.st_x(c.center) as lng,
           sa.id as area_id,
           extensions.st_y(extensions.st_centroid(sa.boundary)) as area_lat,
           extensions.st_x(extensions.st_centroid(sa.boundary)) as area_lng,
           extensions.st_distance(extensions.st_centroid(sa.boundary)::extensions.geography,
                                  extensions.st_boundary(sa.boundary)::extensions.geography) as radius_m
    from geo.cities c
    join geo.regions r on r.id = c.region_id
    join geo.countries co on co.code = r.country_code and co.is_active
    left join lateral (
      select * from geo.service_areas s where s.city_id = c.id and s.is_active order by s.created_at limit 1
    ) sa on true
    where ${scope === "all"} or c.id = any(${sql.array(scope === "all" ? [] : scope)}::uuid[])
    order by c.name`;
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    region: r.region,
    status: r.status,
    timeZone: r.timeZone,
    center: { latitude: r.lat, longitude: r.lng },
    deliveryArea:
      r.area_id && r.area_lat !== null && r.area_lng !== null && r.radius_m !== null
        ? { id: r.area_id, radiusKm: Math.round(r.radius_m / 100) / 10, center: { latitude: r.area_lat, longitude: r.area_lng } }
        : null,
  }));
}

/**
 * Set the city's delivery area as a circle around a centre point. Addresses
 * outside it are refused at quote time. (Drawn polygons and zones can replace
 * the circle later without changing anything else.)
 */
export async function setDeliveryArea(
  actor: Actor,
  cityId: string,
  area: { latitude: number; longitude: number; radiusKm: number },
  requestId: string,
): Promise<void> {
  authorize(actor, "platform.geo.manage", { cityId });
  if (!(area.radiusKm >= 1 && area.radiusKm <= 80)) throw ValidationError("geo.radius_invalid", "Choose a radius between 1 and 80 km.");
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [ok] = await tx<{ near: boolean }[]>`
      select geo.is_near_city(extensions.st_setsrid(extensions.st_makepoint(${area.longitude}, ${area.latitude}), 4326), ${cityId}, 30) as near`;
    if (!ok?.near) throw ValidationError("geo.center_outside_city", "The centre point must be in the city.");
    const boundary = tx`extensions.st_multi(extensions.st_buffer(
        extensions.st_setsrid(extensions.st_makepoint(${area.longitude}, ${area.latitude}), 4326)::extensions.geography,
        ${area.radiusKm * 1000}, 'quad_segs=16')::extensions.geometry)`;
    const [existing] = await tx<{ id: string }[]>`
      select id from geo.service_areas where city_id = ${cityId} and name = 'Main delivery area' for update`;
    let areaId: string;
    if (existing) {
      areaId = existing.id;
      await tx`update geo.service_areas set boundary = ${boundary}, is_active = true where id = ${areaId}`;
    } else {
      const [created] = await tx<{ id: string }[]>`
        insert into geo.service_areas (city_id, name, boundary, is_active) values (${cityId}, 'Main delivery area', ${boundary}, true)
        returning id`;
      areaId = created!.id;
    }
    await recordAudit(tx, {
      actorId: actor.userId,
      organizationId: null,
      action: "geo.delivery_area.updated",
      resourceType: "service_area",
      resourceId: areaId,
      after: { latitude: area.latitude, longitude: area.longitude, radiusKm: area.radiusKm },
    });
  });
}

export const CITY_STATUSES = ["planned", "pilot", "live", "paused"] as const;
export type CityStatus = (typeof CITY_STATUSES)[number];

/** Open, pause or close a city for deliveries. Opening requires a delivery area and prices. */
export async function setCityStatus(actor: Actor, cityId: string, status: CityStatus, requestId: string): Promise<void> {
  authorize(actor, "platform.config.manage", { cityId });
  await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [city] = await tx<{ status: string; areas: number; prices: number }[]>`
      select c.status,
        (select count(*)::int from geo.service_areas s where s.city_id = c.id and s.is_active) as areas,
        (select count(*)::int from pricing.rule_sets p where p.city_id = c.id and p.status = 'active') as prices
      from geo.cities c where c.id = ${cityId} for update`;
    if (!city) throw NotFoundError("city");
    if ((status === "pilot" || status === "live") && (city.areas === 0 || city.prices === 0)) {
      throw ValidationError("geo.city_not_ready", "Set the delivery area and prices before opening the city.");
    }
    await tx`update geo.cities set status = ${status} where id = ${cityId}`;
    await recordAudit(tx, {
      actorId: actor.userId,
      organizationId: null,
      action: "geo.city.status_changed",
      resourceType: "city",
      resourceId: cityId,
      before: { status: city.status },
      after: { status },
    });
  });
}
