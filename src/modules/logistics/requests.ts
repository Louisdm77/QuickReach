import "server-only";
import { MISSED_REASONS, type MissedReason } from "./missed";
import { createHash } from "node:crypto";
import type { JSONValue } from "postgres";
import { type Actor, authorize } from "@/modules/access";
import { estimatedRoadDistanceM, priceDelivery, PricingError, type Quote } from "@/modules/pricing";
import { riderPhotoUrl } from "@/modules/fleet/server";
import { loadActiveRuleSet } from "@/modules/pricing/server";
import { db, type Tx, withTransaction } from "@/platform/db";
import { logger } from "@/platform/logging";
import { getTomTomRoadDistanceM } from "@/platform/maps/tomtom-routing";
import { emitEvent, recordAudit } from "@/platform/events";
import { AppError, ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { canonicalJson } from "@/platform/idempotency";
import { referenceCode } from "@/platform/ids";
import { applyBasisPoints, type CurrencyCode, money, type MoneyDto, toDto } from "@/platform/money";
import { twoDifferentCodes } from "./codes";
import { type DeliveryPaymentInfo, deliveryPaymentInfo, paymentsRequired } from "./delivery-payment";
import { offerToNearest } from "./auto-dispatch";
import { notifyDeliveryReleased } from "./notify";
import { type LivePosition, riderPositionFor } from "./tracking";
import { type DeliveryRequestInput, UNVERIFIED_DAILY_LIMIT } from "./validation";

/**
 * Deliveries requested directly by a business (orders from WhatsApp,
 * Instagram, phone or walk-in). Two steps: quote, then confirm the quote.
 * The price always comes from the server-side quote, never from the form.
 */

const QUOTE_TTL_MINUTES = 15;
const LAUNCH_VEHICLE = "motorcycle";

type Context = {
  organizationId: string;
  orgStatus: string;
  usesLogistics: boolean;
  branch: { id: string; name: string; cityId: string; timeZone: string; cityStatus: string; line1: string; area: string | null; landmark: string | null; phone: string | null; lat: number; lng: number };
};

async function loadContext(tx: Tx, organizationId: string, branchId: string): Promise<Context> {
  const [row] = await tx<{
    org_status: string;
    uses_logistics: boolean;
    branch_id: string;
    branch_name: string;
    city_id: string;
    time_zone: string;
    city_status: string;
    line1: string;
    area: string | null;
    landmark: string | null;
    phone: string | null;
    lat: number;
    lng: number;
  }[]>`
    select o.status as org_status, v.uses_logistics, b.id as branch_id, b.name as branch_name, b.city_id,
           c.time_zone, c.status as city_status, a.line1, a.area, a.landmark, b.phone_e164 as phone,
           extensions.st_y(b.point) as lat, extensions.st_x(b.point) as lng
    from org.organizations o
    join org.vendors v on v.organization_id = o.id
    join org.vendor_branches b on b.organization_id = o.id and b.id = ${branchId} and b.is_active
    join geo.addresses a on a.id = b.address_id
    join geo.cities c on c.id = b.city_id
    where o.id = ${organizationId}`;
  if (!row) throw NotFoundError("branch");
  return {
    organizationId,
    orgStatus: row.org_status,
    usesLogistics: row.uses_logistics,
    branch: {
      id: row.branch_id,
      name: row.branch_name,
      cityId: row.city_id,
      timeZone: row.time_zone,
      cityStatus: row.city_status,
      line1: row.line1,
      area: row.area,
      landmark: row.landmark,
      phone: row.phone,
      lat: row.lat,
      lng: row.lng,
    },
  };
}

function assertCanRequest(ctx: Context): void {
  if (ctx.orgStatus !== "active" && ctx.orgStatus !== "pending_verification") {
    throw new AppError("forbidden", "delivery.business_blocked", "This business can't request deliveries. Contact Dehlivar.");
  }
  if (!ctx.usesLogistics) {
    throw new AppError("forbidden", "delivery.logistics_not_enabled", "Deliveries are not switched on for this business. Contact Dehlivar.");
  }
  if (ctx.branch.cityStatus !== "pilot" && ctx.branch.cityStatus !== "live") {
    throw new AppError("forbidden", "delivery.city_not_open", "Dehlivar deliveries have not opened in this city yet.");
  }
}

async function assertUnderDailyLimit(tx: Tx, ctx: Context): Promise<void> {
  if (ctx.orgStatus === "active") return;
  const [{ today } = { today: 0 }] = await tx<{ today: number }[]>`
    select count(*)::int as today from logistics.deliveries
    where organization_id = ${ctx.organizationId}
      and created_at >= date_trunc('day', now() at time zone ${ctx.branch.timeZone}) at time zone ${ctx.branch.timeZone}`;
  if (today >= UNVERIFIED_DAILY_LIMIT) {
    throw new AppError(
      "forbidden",
      "delivery.unverified_daily_limit",
      `Businesses that aren't verified yet can request ${UNVERIFIED_DAILY_LIMIT} deliveries a day. Dehlivar will verify you soon, which removes the limit.`,
    );
  }
}

/** Identifies exactly what was priced, so a quote can only be used for the same delivery. */
function fingerprint(organizationId: string, input: DeliveryRequestInput): string {
  const facts = {
    organizationId,
    branchId: input.branchId,
    lat: input.latitude.toFixed(6),
    lng: input.longitude.toFixed(6),
    sizeClass: input.sizeClass,
    priority: input.priority,
  };
  return createHash("sha256").update(canonicalJson(facts)).digest("hex");
}

async function priceFor(tx: Tx, ctx: Context, input: Pick<DeliveryRequestInput, "latitude" | "longitude" | "sizeClass" | "priority">, routedDistanceM: number | null) {
  const dropoff = tx`extensions.st_setsrid(extensions.st_makepoint(${input.longitude}, ${input.latitude}), 4326)`;
  const [geo] = await tx<{ area_id: string | null; pickup_inside: boolean; distance_m: number; local_time: string; city: string; dropoff_from_city_m: number; pickup_from_city_m: number }[]>`
    select
      (select s.id from geo.service_areas s where s.city_id = ${ctx.branch.cityId} and s.is_active
         and extensions.st_covers(s.boundary, ${dropoff}) order by s.created_at limit 1) as area_id,
      exists (select 1 from geo.service_areas s join org.vendor_branches b on b.id = ${ctx.branch.id}
         where s.city_id = ${ctx.branch.cityId} and s.is_active and extensions.st_covers(s.boundary, b.point)) as pickup_inside,
      (select extensions.st_distance(b.point::extensions.geography, ${dropoff}::extensions.geography)
         from org.vendor_branches b where b.id = ${ctx.branch.id}) as distance_m,
      to_char(now() at time zone ${ctx.branch.timeZone}, 'HH24:MI') as local_time,
      c.name as city,
      extensions.st_distance(c.center::extensions.geography, ${dropoff}::extensions.geography) as dropoff_from_city_m,
      (select extensions.st_distance(c.center::extensions.geography, b.point::extensions.geography)
         from org.vendor_branches b where b.id = ${ctx.branch.id}) as pickup_from_city_m
    from geo.cities c where c.id = ${ctx.branch.cityId}`;
  if (!geo) throw NotFoundError("city");
  const away = (m: number) => (m < 100_000 ? (m / 1000).toFixed(1) : Math.round(m / 1000).toString());
  if (!geo.pickup_inside) {
    throw ValidationError(
      "delivery.pickup_outside_area",
      `The map pin for your branch "${ctx.branch.name}" is outside the delivery area (it is ${away(geo.pickup_from_city_m)} km from the centre of ${geo.city}). Fix the branch pin on your business page, then try again.`,
    );
  }
  if (!geo.area_id) {
    throw ValidationError(
      "delivery.outside_area",
      `The customer's pin is outside the delivery area (it is ${away(geo.dropoff_from_city_m)} km from the centre of ${geo.city}). Check the pin is at the customer's place.`,
      [{ field: "latitude", issue: "Outside the delivery area. Move the pin to the customer's place." }],
    );
  }

  const ruleSet = await loadActiveRuleSet(tx, ctx.branch.cityId);
  if (!ruleSet) throw new AppError("forbidden", "delivery.no_prices", "Delivery prices have not been set for this city yet.");

  const distanceM = routedDistanceM ?? estimatedRoadDistanceM(geo.distance_m);
  let quote: Quote;
  try {
    quote = priceDelivery(ruleSet.rules, {
      currency: ruleSet.currency as CurrencyCode,
      distanceM,
      sizeClass: input.sizeClass,
      priority: input.priority,
      vehicleType: LAUNCH_VEHICLE,
      dropoffZoneId: null,
      localTime: geo.local_time,
    });
  } catch (error) {
    if (error instanceof PricingError) throw new AppError("internal", "delivery.pricing_misconfigured", "We can't price deliveries right now. Please try again later.", { cause: error });
    throw error;
  }
  return { quote, ruleSetId: ruleSet.id, distanceM, serviceAreaId: geo.area_id, estimatedDistance: routedDistanceM === null };
}

export type QuoteView = {
  quoteId: string;
  total: MoneyDto;
  lines: { label: string; amount: MoneyDto }[];
  distanceKm: string;
  expiresAt: Date;
  estimatedDistance: boolean;
};

export async function quoteDelivery(actor: Actor, organizationId: string, input: DeliveryRequestInput, requestId: string): Promise<QuoteView> {
  authorize(actor, "deliveries.create", { organizationId, branchId: input.branchId });
  // Resolve branch coordinates with a short read, then call TomTom before
  // opening the transaction used to validate and persist the quote.
  const [branchPoint] = await db()<{ lat: number; lng: number }[]>`
    select extensions.st_y(b.point) as lat, extensions.st_x(b.point) as lng
    from org.vendor_branches b
    where b.id = ${input.branchId} and b.organization_id = ${organizationId} and b.is_active`;
  let routedDistanceM: number | null = null;
  if (branchPoint) {
    try {
      routedDistanceM = await getTomTomRoadDistanceM(
        { latitude: branchPoint.lat, longitude: branchPoint.lng },
        { latitude: input.latitude, longitude: input.longitude },
      );
    } catch (error) {
      logger.warn({ module: "pricing", operation: "road_distance", err: error }, "TomTom Routing failed; using estimated road distance");
    }
  }
  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const ctx = await loadContext(tx, organizationId, input.branchId);
    assertCanRequest(ctx);
    await assertUnderDailyLimit(tx, ctx);
    const { quote, ruleSetId, distanceM, estimatedDistance } = await priceFor(tx, ctx, input, routedDistanceM);

    const breakdown: JSONValue = {
      estimatedDistance,
      distanceSource: estimatedDistance ? "straight_line_x_1.35" : "tomtom_motorcycle_route",
      billableKm: quote.billableKm,
      lines: quote.lines.map((l) => ({ kind: l.kind, label: l.label, amount_minor: l.amount.amountMinor.toString() })),
    };
    const [row] = await tx<{ id: string; expires_at: Date }[]>`
      insert into pricing.price_quotes
        (organization_id, rule_set_id, purpose, currency, delivery_fee_minor, service_fee_minor, total_minor,
         distance_m, breakdown, expires_at, input_fingerprint, pickup_branch_id)
      values (${organizationId}, ${ruleSetId}, 'delivery_request', ${quote.total.currency},
              ${quote.deliveryFee.amountMinor}, ${quote.serviceFee.amountMinor}, ${quote.total.amountMinor},
              ${distanceM}, ${tx.json(breakdown)}, now() + make_interval(mins => ${QUOTE_TTL_MINUTES}),
              ${fingerprint(organizationId, input)}, ${input.branchId})
      returning id, expires_at`;
    return {
      quoteId: row!.id,
      total: toDto(quote.total),
      lines: quote.lines.map((l) => ({ label: l.label, amount: toDto(l.amount) })),
      distanceKm: quote.billableKm,
      expiresAt: row!.expires_at,
      estimatedDistance,
    };
  });
}


/**
 * Confirm a quote and create the delivery. Safe to repeat: confirming the same
 * quote twice returns the delivery created the first time.
 */
export async function createDeliveryRequest(
  actor: Actor,
  organizationId: string,
  quoteId: string,
  input: DeliveryRequestInput,
  requestId: string,
): Promise<{ reference: string; needsPayment: boolean }> {
  authorize(actor, "deliveries.create", { organizationId, branchId: input.branchId });
  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [quote] = await tx<{ id: string; expired: boolean; consumed_at: Date | null; input_fingerprint: string | null; currency: string; delivery_fee_minor: bigint; service_fee_minor: bigint; total_minor: bigint; rider_share_bps: number }[]>`
      select q.id, q.expires_at <= now() as expired, q.consumed_at, q.input_fingerprint, q.currency, q.delivery_fee_minor, q.service_fee_minor, q.total_minor,
             r.rider_share_bps
      from pricing.price_quotes q join pricing.rule_sets r on r.id = q.rule_set_id
      where q.id = ${quoteId} and q.organization_id = ${organizationId} and q.purpose = 'delivery_request'
      for update of q`;
    if (!quote) throw NotFoundError("quote");
    if (quote.consumed_at) {
      const [existing] = await tx<{ reference: string; status: string }[]>`select reference, status from logistics.deliveries where price_quote_id = ${quoteId}`;
      if (existing) return { reference: existing.reference, needsPayment: existing.status === "pending" };
    }
    if (quote.expired) throw ConflictError("delivery.quote_expired", "This price has expired. Get a new price and confirm again.");
    if (quote.input_fingerprint !== fingerprint(organizationId, input)) {
      throw ConflictError("delivery.quote_mismatch", "The delivery details changed after the price was given. Get a new price and confirm again.");
    }

    const ctx = await loadContext(tx, organizationId, input.branchId);
    assertCanRequest(ctx);
    // Lock the business so two quick confirms can't both slip under the daily limit.
    await tx`select 1 from org.organizations where id = ${organizationId} for update`;
    await assertUnderDailyLimit(tx, ctx);
    const { serviceAreaId } = await priceFor(tx, ctx, input, null); // re-checks the area without making another routing API call

    let externalRefId: string | null = null;
    if (input.externalReference) {
      const [ref] = await tx<{ id: string }[]>`
        insert into commerce.external_order_references (organization_id, source, external_id)
        values (${organizationId}, 'other', ${input.externalReference})
        on conflict (organization_id, source, external_id) do nothing
        returning id`;
      if (!ref) throw ConflictError("delivery.duplicate_order_reference", `You already requested a delivery for order "${input.externalReference}".`);
      externalRefId = ref.id;
    }

    await tx`update pricing.price_quotes set consumed_at = now() where id = ${quoteId}`;
    const [request] = await tx<{ id: string }[]>`
      insert into logistics.delivery_requests
        (reference, organization_id, branch_id, source, external_reference_id, requested_by_user_id, notes, package_description)
      values (${referenceCode("DR")}, ${organizationId}, ${input.branchId}, 'dashboard', ${externalRefId}, ${actor.userId},
              ${input.instructions}, ${input.packageDescription})
      returning id`;

    // The rider's pay is fixed now, from the prices this quote used (the service fee is Dehlivar's).
    const riderPay = applyBasisPoints(money(quote.delivery_fee_minor, quote.currency as CurrencyCode), quote.rider_share_bps);
    const reference = referenceCode("QD");
    const [delivery] = await tx<{ id: string }[]>`
      insert into logistics.deliveries
        (reference, organization_id, delivery_request_id, pickup_branch_id, city_id, service_area_id, priority,
         required_vehicle_type, size_class, payer, currency, fee_minor, rider_pay_minor, price_quote_id, proof_required)
      values (${reference}, ${organizationId}, ${request!.id}, ${input.branchId}, ${ctx.branch.cityId}, ${serviceAreaId},
              ${input.priority}, ${LAUNCH_VEHICLE}, ${input.sizeClass}, 'vendor', ${quote.currency}, ${quote.total_minor},
              ${riderPay.amountMinor}, ${quoteId}, 'otp')
      returning id`;

    const b = ctx.branch;
    await tx`
      insert into logistics.delivery_stops
        (delivery_id, organization_id, kind, sequence, line1, area, landmark, point, location_source, contact_name, contact_phone_e164)
      values (${delivery!.id}, ${organizationId}, 'pickup', 1, ${b.line1}, ${b.area}, ${b.landmark},
              extensions.st_setsrid(extensions.st_makepoint(${b.lng}, ${b.lat}), 4326), 'branch', ${b.name}, ${b.phone ?? input.recipientPhone})`;
    await tx`
      insert into logistics.delivery_stops
        (delivery_id, organization_id, kind, sequence, line1, area, landmark, instructions, point, location_source,
         location_accuracy_m, contact_name, contact_phone_e164)
      values (${delivery!.id}, ${organizationId}, 'dropoff', 1, ${input.line1}, ${input.area}, ${input.landmark}, ${input.instructions},
              extensions.st_setsrid(extensions.st_makepoint(${input.longitude}, ${input.latitude}), 4326),
              ${input.accuracyM !== null ? "gps" : "map_pin"}, ${input.accuracyM}, ${input.recipientName}, ${input.recipientPhone})`;

    const codes = twoDifferentCodes();
    await tx`insert into logistics.delivery_codes (delivery_id, pickup_code, dropoff_code) values (${delivery!.id}, ${codes.pickup}, ${codes.dropoff})`;

    // With online payment switched on, the delivery waits for payment (it goes
    // to riders once Paystack confirms). Otherwise it goes to riders straight away.
    const needsPayment = paymentsRequired();
    if (!needsPayment) {
      await tx`select set_config('app.transition_event', 'request_driver', true)`;
      await tx`update logistics.deliveries set status = 'searching_for_driver' where id = ${delivery!.id}`;
      await tx`select set_config('app.transition_event', '', true)`;
    }

    await recordAudit(tx, {
      actorId: actor.userId,
      organizationId,
      action: "delivery.requested",
      resourceType: "delivery",
      resourceId: delivery!.id,
      after: { reference, feeMinor: quote.total_minor.toString(), currency: quote.currency },
    });
    const eventId = await emitEvent(tx, { type: "delivery.requested", aggregateType: "delivery", aggregateId: delivery!.id, organizationId, payload: { reference } });
    if (!needsPayment) {
      await notifyDeliveryReleased(tx, delivery!.id, eventId);
      await offerToNearest(tx, delivery!.id);
    }
    return { reference, needsPayment };
  });
}

// ------------------------------------------------------------------- views

export type DeliverySummary = {
  reference: string;
  status: string;
  recipientName: string;
  dropoff: string;
  fee: MoneyDto;
  createdAt: Date;
  branchName: string | null;
};

function authorizeBusinessBranchScope(actor: Actor, permission: "deliveries.view" | "deliveries.create" | "deliveries.cancel", organizationId: string): string[] | null {
  const membership = actor.memberships.find((m) => m.organizationId === organizationId);
  if (membership && membership.branchIds !== null) {
    authorize(actor, permission, { organizationId, branchId: membership.branchIds[0] ?? null });
    return [...membership.branchIds];
  }
  authorize(actor, permission, { organizationId });
  return null;
}
export async function listOrganizationDeliveries(actor: Actor, organizationId: string, limit = 50): Promise<DeliverySummary[]> {
  const branchIds = authorizeBusinessBranchScope(actor, "deliveries.view", organizationId);
  const sql = db();
  const rows = await sql<{ reference: string; status: string; recipient: string; dropoff: string; currency: string; fee: bigint; created_at: Date; branch: string | null }[]>`
    select d.reference, d.status, s.contact_name as recipient, concat_ws(', ', s.line1, s.area) as dropoff,
           d.currency, d.fee_minor as fee, d.created_at, b.name as branch
    from logistics.deliveries d
    join logistics.delivery_stops s on s.delivery_id = d.id and s.kind = 'dropoff'
    left join org.vendor_branches b on b.id = d.pickup_branch_id
    where d.organization_id = ${organizationId}
      and (${branchIds === null} or d.pickup_branch_id = any(${sql.array(branchIds ?? [])}::uuid[]))
    order by d.created_at desc
    limit ${limit}`;
  return rows.map((r) => ({
    reference: r.reference,
    status: r.status,
    recipientName: r.recipient,
    dropoff: r.dropoff,
    fee: { amount_minor: r.fee.toString(), currency: r.currency as CurrencyCode },
    createdAt: r.created_at,
    branchName: r.branch,
  }));
}

export type DeliveryDetail = DeliverySummary & {
  id: string;
  priority: string;
  sizeClass: string;
  packageDescription: string | null;
  /** The rider doing the job, once one has accepted and until it is finished. */
  rider: { driverId: string; name: string; phone: string | null; vehicle: string | null; photoUrl: string | null; ratingAverage: number | null; ratingCount: number } | null;
  /** A rider took the job and handed it back; it is waiting for another rider. */
  handedBack: boolean;
  canCancel: boolean;
  /** Secret key of the customer's tracking link (/t/<token>). */
  trackingToken: string;
  riderPosition: LivePosition | null;
  payment: DeliveryPaymentInfo;
  pickupCode: string | null;
  dropoffCode: string | null;
  /** The rider couldn't hand it over: why (shown while waiting, coming back, and once returned). */
  missed: { reason: string; at: Date } | null;
  stops: { kind: string; line1: string; area: string | null; landmark: string | null; instructions: string | null; contactName: string; contactPhone: string; latitude: number; longitude: number }[];
  history: { status: string; event: string; at: Date }[];
  breakdown: { label: string; amount: MoneyDto }[];
};

export async function getOrganizationDelivery(actor: Actor, organizationId: string, reference: string): Promise<DeliveryDetail> {
  const [found] = await db()<{ id: string; branch_id: string | null }[]>`select id, pickup_branch_id as branch_id from logistics.deliveries where organization_id = ${organizationId} and reference = ${reference}`;
  if (!found) throw NotFoundError("delivery");
  authorize(actor, "deliveries.view", { organizationId, branchId: found.branch_id });
  // The delivery code belongs to the receiver (they see it on their tracking
  // link and in their text). The business that sent it never gets it.
  return { ...(await deliveryDetail(found.id)), dropoffCode: null };
}

/** Everything about one delivery, for the person who booked it. Callers check access first. */
export async function deliveryDetail(deliveryId: string): Promise<DeliveryDetail> {
  const sql = db();
  const [d] = await sql<{ id: string; reference: string; status: string; priority: string; size_class: string; currency: string; fee: bigint; created_at: Date; branch: string | null; pickup_code: string | null; dropoff_code: string | null; package_description: string | null; tracking_token: string; rider_id: string | null; rider_name: string | null; rider_phone: string | null; rider_vehicle: string | null; rider_photo_path: string | null; rider_rating_average: number | null; rider_rating_count: number; handed_back: boolean; missed_reason: string | null; missed_at: Date | null; breakdown: { lines?: { label: string; amount_minor: string }[] } | null }[]>`
    select d.id, d.reference, d.status, d.priority, d.size_class, d.currency, d.fee_minor as fee, d.created_at, b.name as branch,
           c.pickup_code, c.dropoff_code, q.breakdown, r.package_description, d.tracking_token,
           dr.id as rider_id, ru.display_name as rider_name, dr.contact_phone_e164 as rider_phone, dr.profile_photo_path as rider_photo_path,
           nullif(concat_ws(' ', v.color, v.make, v.model, v.plate_number::text), '') as rider_vehicle,
           rr.average as rider_rating_average, rr.count as rider_rating_count,
           exists (select 1 from logistics.delivery_assignments a where a.delivery_id = d.id and a.status = 'released') as handed_back,
           (select f.reason from logistics.delivery_failures f where f.delivery_id = d.id order by f.attempt desc limit 1) as missed_reason,
           (select f.occurred_at from logistics.delivery_failures f where f.delivery_id = d.id order by f.attempt desc limit 1) as missed_at
    from logistics.deliveries d
    left join fleet.drivers dr on dr.id = d.assigned_driver_id
    left join identity.users ru on ru.id = dr.user_id
    left join fleet.vehicles v on v.id = d.assigned_vehicle_id
    left join lateral (
      select round(avg(rv.rating)::numeric, 1)::float8 as average, count(*)::int as count
      from engagement.reviews rv
      where rv.driver_id = dr.id and rv.target = 'driver' and rv.status = 'published'
    ) rr on true
    left join logistics.delivery_requests r on r.id = d.delivery_request_id
    left join org.vendor_branches b on b.id = d.pickup_branch_id
    left join logistics.delivery_codes c on c.delivery_id = d.id
    left join pricing.price_quotes q on q.id = d.price_quote_id
    where d.id = ${deliveryId}`;
  if (!d) throw NotFoundError("delivery");
  const [stops, history] = await Promise.all([
    sql<DeliveryDetail["stops"]>`
      select kind, line1, area, landmark, instructions, contact_name as "contactName", contact_phone_e164 as "contactPhone",
             extensions.st_y(point) as latitude, extensions.st_x(point) as longitude
      from logistics.delivery_stops where delivery_id = ${d.id} order by kind = 'dropoff', sequence`,
    sql<DeliveryDetail["history"]>`
      select to_status as status, event, occurred_at as at from logistics.delivery_status_history
      where delivery_id = ${d.id}
      -- Two steps saved in the same instant (created and released, retry and delivered) share a time: the earlier step comes first.
      order by occurred_at, array_position(array['pending', 'searching_for_driver', 'assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning', 'delivered', 'returned', 'cancelled'], to_status::text)`,
  ]);
  const dropoff = stops.find((s) => s.kind === "dropoff");
  const currency = d.currency as CurrencyCode;
  return {
    id: d.id,
    reference: d.reference,
    status: d.status,
    priority: d.priority,
    sizeClass: d.size_class,
    packageDescription: d.package_description,
    rider:
      d.rider_name && ["assigned", "at_pickup", "picked_up", "in_transit", "failed", "returning", "delivered"].includes(d.status)
        ? { driverId: d.rider_id!, name: d.rider_name, phone: d.rider_phone, vehicle: d.rider_vehicle, photoUrl: await riderPhotoUrl(d.rider_photo_path), ratingAverage: d.rider_rating_average, ratingCount: d.rider_rating_count }
        : null,
    canCancel: ["pending", "searching_for_driver", "assigned", "at_pickup"].includes(d.status),
    handedBack: d.handed_back && d.status === "searching_for_driver",
    trackingToken: d.tracking_token,
    riderPosition: await riderPositionFor(d.id),
    payment: await deliveryPaymentInfo(d.id),
    recipientName: dropoff?.contactName ?? "",
    dropoff: dropoff ? [dropoff.line1, dropoff.area].filter(Boolean).join(", ") : "",
    fee: { amount_minor: d.fee.toString(), currency },
    createdAt: d.created_at,
    branchName: d.branch,
    // Codes are for the business to hand over; hide them once the job is finished.
    // The pickup code is needed again when the rider brings an undelivered package back.
    pickupCode: ["searching_for_driver", "assigned", "at_pickup", "failed", "returning"].includes(d.status) ? d.pickup_code : null,
    dropoffCode: ["searching_for_driver", "assigned", "at_pickup", "picked_up", "in_transit", "failed"].includes(d.status) ? d.dropoff_code : null,
    missed:
      d.missed_reason && d.missed_at && ["failed", "returning", "returned"].includes(d.status)
        ? { reason: MISSED_REASONS[d.missed_reason as MissedReason] ?? d.missed_reason, at: d.missed_at }
        : null,
    stops: [...stops],
    history: [...history],
    breakdown: (d.breakdown?.lines ?? []).map((l) => ({ label: l.label, amount: { amount_minor: l.amount_minor, currency } })),
  };
}


// ----------------------------------------------------------- marketplace

export type OrderDeliveryPrice = { quote: Quote; ruleSetId: string; riderShareBps: number; distanceM: number; cityId: string };

/**
 * Delivery price for a customer's order, from the shop's branch to the
 * customer's pin. Same rules and area checks as business deliveries.
 */
export async function priceOrderDelivery(
  tx: Tx,
  input: { organizationId: string; branchId: string; latitude: number; longitude: number; sizeClass: DeliveryRequestInput["sizeClass"] },
  routedDistanceM: number | null,
): Promise<OrderDeliveryPrice> {
  const ctx = await loadContext(tx, input.organizationId, input.branchId);
  if (ctx.orgStatus !== "active") throw new AppError("forbidden", "order.shop_unavailable", "This shop isn't taking orders right now.");
  if (ctx.branch.cityStatus !== "pilot" && ctx.branch.cityStatus !== "live") {
    throw new AppError("forbidden", "delivery.city_not_open", "Dehlivar deliveries have not opened in this city yet.");
  }
  const priced = await priceFor(tx, ctx, { latitude: input.latitude, longitude: input.longitude, sizeClass: input.sizeClass, priority: "standard" }, routedDistanceM);
  const [rs] = await tx<{ bps: number }[]>`select rider_share_bps as bps from pricing.rule_sets where id = ${priced.ruleSetId}`;
  return { quote: priced.quote, ruleSetId: priced.ruleSetId, riderShareBps: rs?.bps ?? 8000, distanceM: priced.distanceM, cityId: ctx.branch.cityId };
}

/** Deliveries the business booked but hasn't paid for yet (shown beside its Deliveries tab). */
export async function countDeliveriesAwaitingPayment(actor: Actor, organizationId: string): Promise<number> {
  const branchIds = authorizeBusinessBranchScope(actor, "deliveries.view", organizationId);
  const sql = db();
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from logistics.deliveries
    where organization_id = ${organizationId} and status = 'pending' and created_at > now() - interval '3 days'
      and (${branchIds === null} or pickup_branch_id = any(${sql.array(branchIds ?? [])}::uuid[]))`;
  return row?.n ?? 0;
}
