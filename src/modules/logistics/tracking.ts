import "server-only";
import { type Actor, authorize } from "@/modules/access";
import { db } from "@/platform/db";
import { ForbiddenError, ValidationError } from "@/platform/errors";
import type { DeliveryStatus } from "./delivery-machine";
import { publicDropoffArea } from "./tracking-label";

/**
 * Live location and the customer's tracking page.
 *
 * Riders' phones report their position while they are online. The position
 * is shown to the customer (by secret link) and to the business only while
 * the rider is actually doing their delivery, never before or after.
 */

/** Ignore reports more often than this (battery and database friendly). */
const MIN_REPORT_INTERVAL_S = 8;
/** A position older than this is not shown as "live". */
export const LIVE_POSITION_MAX_AGE_MIN = 10;

// "failed": the rider is at the drop-off waiting for the receiver.
const ON_THE_JOB: readonly DeliveryStatus[] = ["assigned", "at_pickup", "picked_up", "in_transit", "failed"];

export type PositionReport = { latitude: number; longitude: number; accuracyM: number | null; headingDeg: number | null; speedKmh: number | null; recordedAt: Date };

export async function reportRiderPosition(actor: Actor, p: PositionReport): Promise<{ stored: boolean }> {
  authorize(actor, "driver.location.report");
  const driverId = actor.driverId;
  if (!driverId) throw ForbiddenError("rider.not_a_rider");
  if (!Number.isFinite(p.latitude) || !Number.isFinite(p.longitude) || Math.abs(p.latitude) > 90 || Math.abs(p.longitude) > 180) {
    throw ValidationError("location.invalid", "That location is not valid.");
  }
  const age = Date.now() - p.recordedAt.getTime();
  // Too old, from the future, or too vague to help anyone: skip quietly.
  if (!Number.isFinite(age) || age > 2 * 60_000 || age < -60_000) return { stored: false };
  if (p.accuracyM !== null && p.accuracyM > 2000) return { stored: false };

  const sql = db();
  const rows = await sql<{ driver_id: string }[]>`
    insert into fleet.driver_positions (driver_id, point, accuracy_m, heading_deg, speed_kmh, recorded_at)
    select d.id, extensions.st_setsrid(extensions.st_makepoint(${p.longitude}, ${p.latitude}), 4326),
           ${p.accuracyM === null ? null : Math.round(p.accuracyM)},
           ${p.headingDeg === null || !Number.isFinite(p.headingDeg) ? null : Math.round(((p.headingDeg % 360) + 360) % 360)},
           ${p.speedKmh === null || !Number.isFinite(p.speedKmh) ? null : Math.max(0, Math.min(250, Math.round(p.speedKmh)))},
           ${p.recordedAt}
    from fleet.drivers d
    where d.id = ${driverId} and d.status = 'active'
      and (exists (select 1 from fleet.driver_availability a where a.driver_id = d.id and a.state = 'online')
           or exists (select 1 from logistics.deliveries x where x.assigned_driver_id = d.id and x.status in ${sql(ON_THE_JOB)}))
    on conflict (driver_id) do update
      set point = excluded.point, accuracy_m = excluded.accuracy_m, heading_deg = excluded.heading_deg,
          speed_kmh = excluded.speed_kmh, recorded_at = excluded.recorded_at, received_at = now()
      where fleet.driver_positions.recorded_at < excluded.recorded_at
        and fleet.driver_positions.received_at < now() - make_interval(secs => ${MIN_REPORT_INTERVAL_S})
    returning driver_id`;
  return { stored: rows.length > 0 };
}

export type LivePosition = { latitude: number; longitude: number; updatedAt: Date };

/** The assigned rider's position for a delivery, only while they are on it and only if recent. */
export async function riderPositionFor(deliveryId: string): Promise<LivePosition | null> {
  const sql = db();
  const [row] = await sql<{ lat: number; lng: number; at: Date }[]>`
    select extensions.st_y(p.point) as lat, extensions.st_x(p.point) as lng, p.recorded_at as at
    from logistics.deliveries d
    join fleet.driver_positions p on p.driver_id = d.assigned_driver_id
    where d.id = ${deliveryId} and d.status in ${sql(ON_THE_JOB)}
      and p.recorded_at > now() - make_interval(mins => ${LIVE_POSITION_MAX_AGE_MIN})`;
  return row ? { latitude: row.lat, longitude: row.lng, updatedAt: row.at } : null;
}

export type TrackingView = {
  businessName: string;
  status: DeliveryStatus;
  createdAt: Date;
  deliveredAt: Date | null;
  rider: { driverId: string; firstName: string; vehicle: string | null; ratingAverage: number | null; ratingCount: number } | null;
  riderPosition: LivePosition | null;
  pickup: { latitude: number; longitude: number };
  dropoff: { area: string; latitude: number; longitude: number };
  /** True when the delivery ended long enough ago that only a summary is shown. */
  archived: boolean;
  /**
   * The code the receiver gives the rider, shown to whoever holds the link
   * (the receiver) until the package is delivered. The pickup code never is.
   */
  deliveryCode: string | null;
  /** Only while the rider is at the drop-off and couldn't reach the receiver: so the receiver can call them. */
  riderPhone: string | null;
};

/**
 * What the customer's tracking link shows. No sign-in: the token is the key.
 * Deliberately excludes phone numbers, the pickup code, the full address and
 * prices. The delivery code is shown while the delivery is on its way, so the
 * receiver has it in the app instead of waiting for a text or WhatsApp.
 */
export async function getTrackingView(token: string): Promise<TrackingView | null> {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return null;
  const sql = db();
  const [d] = await sql<{
    id: string;
    rider_id: string | null;
    status: DeliveryStatus;
    business: string;
    created_at: Date;
    delivered_at: Date | null;
    status_changed_at: Date;
    rider_name: string | null;
    vehicle: string | null;
    rider_rating_average: number | null;
    rider_rating_count: number;
    p_lat: number;
    p_lng: number;
    area: string | null;
    x_lat: number;
    x_lng: number;
    code: string | null;
    rider_phone: string | null;
  }[]>`
    select d.id, d.status, case when o.slug = 'personal-sends' then p.contact_name else o.display_name end as business, d.created_at, d.delivered_at, d.status_changed_at,
           dr.id as rider_id, u.display_name as rider_name, nullif(concat_ws(' ', v.color, v.make, v.model), '') as vehicle,
           rr.average as rider_rating_average, rr.count as rider_rating_count,
           extensions.st_y(p.point) as p_lat, extensions.st_x(p.point) as p_lng,
           x.area, extensions.st_y(x.point) as x_lat, extensions.st_x(x.point) as x_lng, k.dropoff_code as code, dr.contact_phone_e164 as rider_phone
    from logistics.deliveries d
    left join logistics.delivery_codes k on k.delivery_id = d.id
    join org.organizations o on o.id = d.organization_id
    join logistics.delivery_stops p on p.delivery_id = d.id and p.kind = 'pickup'
    join logistics.delivery_stops x on x.delivery_id = d.id and x.kind = 'dropoff'
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users u on u.id = dr.user_id
    left join fleet.vehicles v on v.id = d.assigned_vehicle_id
    left join lateral (
      select round(avg(rv.rating)::numeric, 1)::float8 as average, count(*)::int as count
      from engagement.reviews rv
      where rv.driver_id = dr.id and rv.target = 'driver' and rv.status = 'published'
    ) rr on true
    where d.tracking_token = ${token}`;
  if (!d) return null;
  const onJob = ON_THE_JOB.includes(d.status);
  const finished = !onJob && !["pending", "searching_for_driver"].includes(d.status);
  const archived = finished && Date.now() - d.status_changed_at.getTime() > 3 * 24 * 60 * 60 * 1000;
  return {
    businessName: d.business,
    status: d.status,
    createdAt: d.created_at,
    deliveredAt: d.delivered_at,
    rider: onJob && d.rider_name && d.rider_id ? { driverId: d.rider_id, firstName: d.rider_name.split(/\s+/)[0] ?? d.rider_name, vehicle: d.vehicle, ratingAverage: d.rider_rating_average, ratingCount: d.rider_rating_count } : null,
    riderPosition: onJob ? await riderPositionFor(d.id) : null,
    pickup: { latitude: d.p_lat, longitude: d.p_lng },
    dropoff: { area: publicDropoffArea(d.area), latitude: d.x_lat, longitude: d.x_lng },
    archived,
    deliveryCode: ["searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit", "failed"].includes(d.status) ? d.code : null,
    riderPhone: d.status === "failed" ? d.rider_phone : null,
  };
}
