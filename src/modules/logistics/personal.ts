import "server-only";
import { createHash } from "node:crypto";
import type { JSONValue } from "postgres";
import { type Actor, authorize } from "@/modules/access";
import { estimatedRoadDistanceM, priceDelivery, PricingError, type Quote } from "@/modules/pricing";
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
import { confirmChargeByReference, openDeliveryCheckout, type PendingDelivery, paymentsRequired, sendRefundAfterCancel, settleOnCancel } from "./delivery-payment";
import { pushRiderJobCancelled } from "./notify";
import { type DeliveryDetail, deliveryDetail } from "./requests";
import { transition } from "./transitions";
import type { SendPackageInput } from "./validation";

/**
 * People sending a package to someone else: from a pickup pin to a drop-off
 * pin, priced on the server with the city's delivery prices, paid online
 * before a rider is sent. The sender hands the rider the pickup code; the
 * receiver gets a text with the tracking link and the delivery code.
 *
 * These deliveries belong to one Deliverr-owned organization ("Personal
 * delivery"), created the first time someone sends a package, and record the
 * customer who sent them.
 */
export const PERSONAL_ORG_SLUG = "personal-sends";
const QUOTE_TTL_MINUTES = 15;
const LAUNCH_VEHICLE = "motorcycle";

function requireCustomer(actor: Actor): string {
  if (!actor.customerId) throw new AppError("forbidden", "send.not_customer", "Sign in with a customer account to send a package.");
  return actor.customerId;
}

/** The organization personal sends belong to (made on first use). */
async function personalOrganization(tx: Tx, userId: string, cityId: string): Promise<string> {
  const [found] = await tx<{ id: string }[]>`select id from org.organizations where slug = ${PERSONAL_ORG_SLUG}`;
  if (found) return found.id;
  await tx`
    insert into org.organizations (slug, display_name, country_code, status, verified_at, created_by)
    select ${PERSONAL_ORG_SLUG}, 'Personal delivery', r.country_code, 'active', now(), ${userId}
    from geo.cities c join geo.regions r on r.id = c.region_id where c.id = ${cityId}
    on conflict (slug) do nothing`;
  const [row] = await tx<{ id: string }[]>`select id from org.organizations where slug = ${PERSONAL_ORG_SLUG}`;
  return row!.id;
}

function fingerprint(customerId: string, input: SendPackageInput): string {
  const facts = {
    customerId,
    from: [input.pickupLatitude.toFixed(6), input.pickupLongitude.toFixed(6)],
    to: [input.latitude.toFixed(6), input.longitude.toFixed(6)],
    sizeClass: input.sizeClass,
  };
  return createHash("sha256").update(canonicalJson(facts)).digest("hex");
}

type Priced = { quote: Quote; ruleSetId: string; riderShareBps: number; distanceM: number; cityId: string; serviceAreaId: string; estimatedDistance: boolean };

/** Both pins must be inside one open city's delivery area. */
async function pricePointToPoint(tx: Tx, input: SendPackageInput, routedDistanceM: number | null): Promise<Priced> {
  const from = tx`extensions.st_setsrid(extensions.st_makepoint(${input.pickupLongitude}, ${input.pickupLatitude}), 4326)`;
  const to = tx`extensions.st_setsrid(extensions.st_makepoint(${input.longitude}, ${input.latitude}), 4326)`;
  const [pickupArea] = await tx<{ city_id: string; time_zone: string; city: string; status: string }[]>`
    select s.city_id, c.time_zone, c.name as city, c.status from geo.service_areas s join geo.cities c on c.id = s.city_id
    where s.is_active and extensions.st_covers(s.boundary, ${from})
    order by c.status in ('pilot', 'live') desc, s.created_at limit 1`;
  if (!pickupArea) {
    throw ValidationError("send.pickup_outside_area", "Deliverr doesn't collect from there yet. Check the pickup pin is in the right place.", [
      { field: "pickupLatitude", issue: "Outside the delivery area." },
    ]);
  }
  if (pickupArea.status !== "pilot" && pickupArea.status !== "live") {
    throw new AppError("forbidden", "delivery.city_not_open", "Deliverr deliveries have not opened in this city yet.");
  }
  const [geo] = await tx<{ area_id: string | null; distance_m: number; local_time: string }[]>`
    select (select s.id from geo.service_areas s where s.city_id = ${pickupArea.city_id} and s.is_active
              and extensions.st_covers(s.boundary, ${to}) order by s.created_at limit 1) as area_id,
           extensions.st_distance(${from}::extensions.geography, ${to}::extensions.geography) as distance_m,
           to_char(now() at time zone ${pickupArea.time_zone}, 'HH24:MI') as local_time`;
  if (!geo?.area_id) {
    throw ValidationError("send.dropoff_outside_area", `The drop-off pin is outside the area Deliverr delivers to in ${pickupArea.city}. Check it's at the right place.`, [
      { field: "latitude", issue: "Outside the delivery area." },
    ]);
  }
  if (geo.distance_m < 50) {
    throw ValidationError("send.same_place", "The pickup and drop-off pins are in the same place. Move the drop-off pin to where the package is going.", [
      { field: "latitude", issue: "Same place as the pickup." },
    ]);
  }
  const ruleSet = await loadActiveRuleSet(tx, pickupArea.city_id);
  if (!ruleSet) throw new AppError("forbidden", "delivery.no_prices", "Delivery prices have not been set for this city yet.");
  const distanceM = routedDistanceM ?? estimatedRoadDistanceM(geo.distance_m);
  let quote: Quote;
  try {
    quote = priceDelivery(ruleSet.rules, {
      currency: ruleSet.currency as CurrencyCode,
      distanceM,
      sizeClass: input.sizeClass,
      priority: "standard",
      vehicleType: LAUNCH_VEHICLE,
      dropoffZoneId: null,
      localTime: geo.local_time,
    });
  } catch (error) {
    if (error instanceof PricingError) throw new AppError("internal", "delivery.pricing_misconfigured", "We can't price deliveries right now. Please try again later.", { cause: error });
    throw error;
  }
  return { quote, ruleSetId: ruleSet.id, riderShareBps: ruleSet.riderShareBps, distanceM, cityId: pickupArea.city_id, serviceAreaId: geo.area_id, estimatedDistance: routedDistanceM === null };
}

export type PersonalQuote = { quoteId: string; total: MoneyDto; lines: { label: string; amount: MoneyDto }[]; distanceKm: string; expiresAt: Date; canPay: boolean; estimatedDistance: boolean };

export async function quotePersonalDelivery(actor: Actor, input: SendPackageInput, requestId: string): Promise<PersonalQuote> {
  authorize(actor, "customer.orders.create");
  const customerId = requireCustomer(actor);
  // TomTom is an external network call; finish it before opening the quote transaction.
  let routedDistanceM: number | null = null;
  try {
    routedDistanceM = await getTomTomRoadDistanceM(
      { latitude: input.pickupLatitude, longitude: input.pickupLongitude },
      { latitude: input.latitude, longitude: input.longitude },
    );
  } catch (error) {
    logger.warn({ module: "pricing", operation: "personal_road_distance", err: error }, "TomTom Routing failed; using estimated road distance");
  }
  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const priced = await pricePointToPoint(tx, input, routedDistanceM);
    const orgId = await personalOrganization(tx, actor.userId, priced.cityId);
    const { quote } = priced;
    const breakdown: JSONValue = {
      estimatedDistance: priced.estimatedDistance,
      distanceSource: priced.estimatedDistance ? "straight_line_x_1.35" : "tomtom_motorcycle_route",
      billableKm: quote.billableKm,
      lines: quote.lines.map((l) => ({ kind: l.kind, label: l.label, amount_minor: l.amount.amountMinor.toString() })),
    };
    const [row] = await tx<{ id: string; expires_at: Date }[]>`
      insert into pricing.price_quotes
        (organization_id, customer_id, rule_set_id, purpose, currency, delivery_fee_minor, service_fee_minor, total_minor,
         distance_m, breakdown, expires_at, input_fingerprint)
      values (${orgId}, ${customerId}, ${priced.ruleSetId}, 'delivery_request', ${quote.total.currency},
              ${quote.deliveryFee.amountMinor}, ${quote.serviceFee.amountMinor}, ${quote.total.amountMinor},
              ${priced.distanceM}, ${tx.json(breakdown)}, now() + make_interval(mins => ${QUOTE_TTL_MINUTES}), ${fingerprint(customerId, input)})
      returning id, expires_at`;
    return {
      quoteId: row!.id,
      total: toDto(quote.total),
      lines: quote.lines.map((l) => ({ label: l.label, amount: toDto(l.amount) })),
      distanceKm: quote.billableKm,
      expiresAt: row!.expires_at,
      canPay: paymentsRequired(),
      estimatedDistance: priced.estimatedDistance,
    };
  });
}

/** Loads one of this customer's sends, locked, for paying. */
async function loadOwnForPayment(tx: Tx, customerId: string, reference: string): Promise<PendingDelivery> {
  const [d] = await tx<PendingDelivery[]>`
    select d.id, d.organization_id, d.status, d.reference, d.currency, d.fee_minor, o.slug::text as slug
    from logistics.deliveries d
    join logistics.delivery_requests r on r.id = d.delivery_request_id
    join org.organizations o on o.id = d.organization_id
    where d.reference = ${reference} and r.sender_customer_id = ${customerId}
    for update of d`;
  if (!d) throw NotFoundError("delivery");
  return d;
}

/**
 * Books the delivery from a quote and returns Paystack's payment page. The
 * delivery goes to riders once the payment is confirmed. Safe to repeat.
 */
export async function createPersonalDelivery(actor: Actor, quoteId: string, input: SendPackageInput, requestId: string): Promise<{ reference: string; checkoutUrl: string }> {
  authorize(actor, "customer.orders.create");
  const customerId = requireCustomer(actor);
  if (!paymentsRequired()) throw new AppError("conflict", "send.payments_off", "Online payment isn't set up yet, so packages can't be sent. Please try again later.");
  const reference = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [quote] = await tx<{ id: string; expired: boolean; consumed_at: Date | null; fingerprint: string | null; organization_id: string; currency: string; delivery_fee: bigint; total: bigint; bps: number }[]>`
      select q.id, q.expires_at <= now() as expired, q.consumed_at, q.input_fingerprint as fingerprint, q.organization_id, q.currency,
             q.delivery_fee_minor as delivery_fee, q.total_minor as total, r.rider_share_bps as bps
      from pricing.price_quotes q join pricing.rule_sets r on r.id = q.rule_set_id
      where q.id = ${quoteId} and q.customer_id = ${customerId} and q.purpose = 'delivery_request'
      for update of q`;
    if (!quote) throw NotFoundError("quote");
    if (quote.consumed_at) {
      const [existing] = await tx<{ reference: string }[]>`select reference from logistics.deliveries where price_quote_id = ${quoteId}`;
      if (existing) return existing.reference;
    }
    if (quote.expired) throw ConflictError("delivery.quote_expired", "This price has expired. Check the total and pay again.");
    if (quote.fingerprint !== fingerprint(customerId, input)) {
      throw ConflictError("delivery.quote_mismatch", "The addresses changed after the price was given. Check the total and pay again.");
    }
    const priced = await pricePointToPoint(tx, input, null); // re-checks both pins without another routing API call
    await tx`update pricing.price_quotes set consumed_at = now() where id = ${quoteId}`;

    const [request] = await tx<{ id: string }[]>`
      insert into logistics.delivery_requests
        (reference, organization_id, source, requested_by_user_id, sender_customer_id, notes, package_description)
      values (${referenceCode("DR")}, ${quote.organization_id}, 'personal', ${actor.userId}, ${customerId}, ${input.instructions}, ${input.packageDescription})
      returning id`;
    const riderPay = applyBasisPoints(money(quote.delivery_fee, quote.currency as CurrencyCode), quote.bps);
    const ref = referenceCode("QD");
    const [delivery] = await tx<{ id: string }[]>`
      insert into logistics.deliveries
        (reference, organization_id, delivery_request_id, city_id, service_area_id, priority, required_vehicle_type,
         size_class, payer, currency, fee_minor, rider_pay_minor, price_quote_id, proof_required)
      values (${ref}, ${quote.organization_id}, ${request!.id}, ${priced.cityId}, ${priced.serviceAreaId}, 'standard', ${LAUNCH_VEHICLE},
              ${input.sizeClass}, 'customer', ${quote.currency}, ${quote.total}, ${riderPay.amountMinor}, ${quoteId}, 'otp')
      returning id`;
    const id = delivery!.id;
    await tx`
      insert into logistics.delivery_stops
        (delivery_id, organization_id, kind, sequence, line1, area, landmark, point, location_source, location_accuracy_m, contact_name, contact_phone_e164)
      values (${id}, ${quote.organization_id}, 'pickup', 1, ${input.pickupLine1}, ${input.pickupArea}, ${input.pickupLandmark},
              extensions.st_setsrid(extensions.st_makepoint(${input.pickupLongitude}, ${input.pickupLatitude}), 4326),
              ${input.pickupAccuracyM !== null ? "gps" : "map_pin"}, ${input.pickupAccuracyM}, ${input.senderName}, ${input.senderPhone})`;
    await tx`
      insert into logistics.delivery_stops
        (delivery_id, organization_id, kind, sequence, line1, area, landmark, instructions, point, location_source, location_accuracy_m, contact_name, contact_phone_e164)
      values (${id}, ${quote.organization_id}, 'dropoff', 1, ${input.line1}, ${input.area}, ${input.landmark}, ${input.instructions},
              extensions.st_setsrid(extensions.st_makepoint(${input.longitude}, ${input.latitude}), 4326),
              ${input.accuracyM !== null ? "gps" : "map_pin"}, ${input.accuracyM}, ${input.recipientName}, ${input.recipientPhone})`;
    const codes = twoDifferentCodes();
    await tx`insert into logistics.delivery_codes (delivery_id, pickup_code, dropoff_code) values (${id}, ${codes.pickup}, ${codes.dropoff})`;
    await recordAudit(tx, { actorId: actor.userId, organizationId: quote.organization_id, action: "delivery.sent_by_person", resourceType: "delivery", resourceId: id, after: { reference: ref, feeMinor: quote.total.toString() } });
    await emitEvent(tx, { type: "delivery.requested", aggregateType: "delivery", aggregateId: id, organizationId: quote.organization_id, payload: { reference: ref, personal: true } });
    return ref;
  });
  const { checkoutUrl } = await payForSend(actor, reference, requestId);
  return { reference, checkoutUrl };
}

/** Opens (or reuses) the payment page for an unpaid send. */
export async function payForSend(actor: Actor, reference: string, requestId: string): Promise<{ checkoutUrl: string }> {
  const customerId = requireCustomer(actor);
  return openDeliveryCheckout(actor.userId, (tx) => loadOwnForPayment(tx, customerId, reference), (d) => `/send/${d.reference}?payment=return`, requestId);
}

/** Back from the payment page: ask Paystack directly and apply the answer. */
export async function confirmSendPayment(actor: Actor, reference: string, requestId: string): Promise<"paid" | "pending" | "failed" | "none"> {
  const customerId = requireCustomer(actor);
  if (!paymentsRequired()) return "none";
  const [row] = await db()<{ ref: string; status: string }[]>`
    select i.provider_reference as ref, i.status from finance.payment_intents i
    join logistics.deliveries d on d.id = i.delivery_id
    join logistics.delivery_requests r on r.id = d.delivery_request_id
    where d.reference = ${reference} and r.sender_customer_id = ${customerId}
    order by i.created_at desc limit 1`;
  if (!row) return "none";
  if (["successful", "refunded", "partially_refunded"].includes(row.status)) return "paid";
  if (row.status !== "initiated" && row.status !== "pending") return "failed";
  return confirmChargeByReference(row.ref, requestId);
}

/** Cancel before the rider has the package. A paid send is refunded in full. */
export async function cancelMySend(actor: Actor, reference: string, requestId: string): Promise<void> {
  const customerId = requireCustomer(actor);
  const refund = await withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const d = await loadOwnForPayment(tx, customerId, reference);
    if (d.status === "cancelled") return null;
    if (!["pending", "searching_for_driver", "assigned", "at_pickup"].includes(d.status)) {
      throw ConflictError("delivery.cannot_cancel", "The rider already has the package, so it can't be cancelled. Call Deliverr.");
    }
    await tx`update logistics.delivery_assignments set status = 'cancelled', ended_at = now(), responded_at = coalesce(responded_at, now()) where delivery_id = ${d.id} and status in ('accepted', 'offered')`;
    await transition(tx, d.id, "cancel", { status: "cancelled" }, "cancelled_by_sender");
    await recordAudit(tx, { actorId: actor.userId, organizationId: d.organization_id, action: "delivery.cancelled_by_sender", resourceType: "delivery", resourceId: d.id, before: { status: d.status } });
    const eventId = await emitEvent(tx, { type: "delivery.cancelled", aggregateType: "delivery", aggregateId: d.id, organizationId: d.organization_id, payload: { reference } });
    await pushRiderJobCancelled(tx, d.id, "sender", eventId);
    return settleOnCancel(tx, d.id, actor.userId, "Cancelled by the sender before pickup");
  });
  await sendRefundAfterCancel(refund, requestId);
}

export type SendSummary = { reference: string; status: string; recipientName: string; dropoff: string; fee: MoneyDto; createdAt: Date; paid: boolean };

export async function listMySends(actor: Actor): Promise<SendSummary[]> {
  authorize(actor, "customer.deliveries.track");
  const customerId = requireCustomer(actor);
  const rows = await db()<{ reference: string; status: string; recipient: string; dropoff: string; currency: string; fee: bigint; created_at: Date; paid: boolean }[]>`
    select d.reference, d.status, s.contact_name as recipient, concat_ws(', ', s.line1, s.area) as dropoff, d.currency, d.fee_minor as fee, d.created_at,
           exists (select 1 from finance.payment_intents i where i.delivery_id = d.id and i.status in ('successful', 'refunded', 'partially_refunded')) as paid
    from logistics.deliveries d
    join logistics.delivery_requests r on r.id = d.delivery_request_id
    join logistics.delivery_stops s on s.delivery_id = d.id and s.kind = 'dropoff'
    where r.sender_customer_id = ${customerId}
    order by d.created_at desc limit 50`;
  return rows.map((r) => ({
    reference: r.reference,
    status: r.status,
    recipientName: r.recipient,
    dropoff: r.dropoff,
    fee: toDto(money(r.fee, r.currency as CurrencyCode)),
    createdAt: r.created_at,
    paid: r.paid,
  }));
}

export async function getMySend(actor: Actor, reference: string): Promise<DeliveryDetail> {
  authorize(actor, "customer.deliveries.track");
  const customerId = requireCustomer(actor);
  const [found] = await db()<{ id: string }[]>`
    select d.id from logistics.deliveries d join logistics.delivery_requests r on r.id = d.delivery_request_id
    where d.reference = ${reference} and r.sender_customer_id = ${customerId}`;
  if (!found) throw NotFoundError("delivery");
  return deliveryDetail(found.id);
}

/** The customer's packages still on their way (shown beside their Send tab). */
export async function countMyLiveSends(actor: Actor): Promise<number> {
  if (!actor.customerId) return 0;
  const [row] = await db()<{ n: number }[]>`
    select count(*)::int as n from logistics.deliveries d join logistics.delivery_requests r on r.id = d.delivery_request_id
    where r.sender_customer_id = ${actor.customerId} and d.status in ('pending', 'searching_for_driver', 'assigned', 'at_pickup', 'picked_up', 'in_transit', 'failed', 'returning')
      and d.created_at > now() - interval '3 days'`;
  return row?.n ?? 0;
}
