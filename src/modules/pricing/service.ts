import "server-only";
import type { JSONValue } from "postgres";
import { type Actor, authorize } from "@/modules/access";
import { db, type Sql, type Tx, withTransaction } from "@/platform/db";
import { emitEvent, recordAudit } from "@/platform/events";
import { NotFoundError, ValidationError } from "@/platform/errors";
import { money, toMajorString } from "@/platform/money";
import { type PricingRule, rulesFromSettings, settingsFromRules, type SimplePriceSettings } from "./engine";

type RuleRow = {
  kind: PricingRule["kind"];
  amount_minor: bigint | null;
  basis_points: number | null;
  zone_id: string | null;
  vehicle_type: string | null;
  priority: PricingRule["priority"];
  size_class: PricingRule["sizeClass"];
  starts_at_local: string | null;
  ends_at_local: string | null;
};

export type ActiveRuleSet = { id: string; version: number; currency: string; effectiveFrom: Date; riderShareBps: number; rules: PricingRule[] };

/** The rule set in force for a city right now (city-wide; per-area sets come later). */
export async function loadActiveRuleSet(sql: Sql | Tx, cityId: string): Promise<ActiveRuleSet | null> {
  const [set] = await sql<{ id: string; version: number; currency: string; effective_from: Date; rider_share_bps: number }[]>`
    select id, version, currency, effective_from, rider_share_bps from pricing.rule_sets
    where city_id = ${cityId} and service_area_id is null and status = 'active'
      and effective_from <= now() and (effective_to is null or effective_to > now())
    order by effective_from desc limit 1`;
  if (!set) return null;
  const rows = await sql<RuleRow[]>`
    select kind, amount_minor, basis_points, zone_id, vehicle_type, priority, size_class,
           to_char(starts_at_local, 'HH24:MI') as starts_at_local, to_char(ends_at_local, 'HH24:MI') as ends_at_local
    from pricing.rules where rule_set_id = ${set.id} order by position`;
  return {
    id: set.id,
    version: set.version,
    currency: set.currency,
    effectiveFrom: set.effective_from,
    riderShareBps: set.rider_share_bps,
    rules: rows.map((r) => ({
      kind: r.kind,
      amountMinor: r.amount_minor,
      basisPoints: r.basis_points,
      zoneId: r.zone_id,
      vehicleType: r.vehicle_type,
      priority: r.priority,
      sizeClass: r.size_class,
      startsAtLocal: r.starts_at_local,
      endsAtLocal: r.ends_at_local,
    })),
  };
}

export type CityPricing = { version: number; effectiveFrom: Date; currency: string; riderShareBps: number; settings: SimplePriceSettings } | null;

export async function getCityPricing(actor: Actor, cityId: string): Promise<CityPricing> {
  authorize(actor, "pricing.view", { cityId });
  const set = await loadActiveRuleSet(db(), cityId);
  if (!set) return null;
  const settings = settingsFromRules(set.rules);
  return settings ? { version: set.version, effectiveFrom: set.effectiveFrom, currency: set.currency, riderShareBps: set.riderShareBps, settings } : null;
}

const settingsJson = (s: SimplePriceSettings, currency: string): JSONValue => {
  const show = (v: bigint | null) => (v === null ? null : toMajorString(money(v, currency as "NGN")));
  return {
    currency,
    baseFee: show(s.baseFeeMinor),
    perKm: show(s.perKmMinor),
    minimum: show(s.minimumMinor),
    maximum: show(s.maximumMinor),
    express: show(s.expressSurchargeMinor),
    large: show(s.largeSurchargeMinor),
    bulky: show(s.bulkySurchargeMinor),
    serviceFeePercent: s.serviceFeeBps === null || s.serviceFeeBps === undefined ? null : s.serviceFeeBps / 100,
    serviceFee: show(s.serviceFeeMinor ?? null),
  };
};

/**
 * Put new prices in force immediately. The previous rule set is retired (kept
 * for history: old quotes and deliveries still point at it) and a new version
 * starts now. Needs pricing.manage and a fresh second factor.
 */
/** Default rider share for a new price version when none is given: 80%. */
export const DEFAULT_RIDER_SHARE_BPS = 8000;

export async function savePriceSettings(
  actor: Actor,
  cityId: string,
  settings: SimplePriceSettings,
  requestId: string,
  riderShareBps: number = DEFAULT_RIDER_SHARE_BPS,
): Promise<{ version: number }> {
  if (!Number.isInteger(riderShareBps) || riderShareBps < 0 || riderShareBps > 10_000) {
    throw ValidationError("pricing.rider_share_invalid", "The rider's share must be between 0% and 100%.", [{ field: "riderShare", issue: "Out of range." }]);
  }
  authorize(actor, "pricing.manage", { cityId });
  return withTransaction({ actorId: actor.userId, actorType: "user", requestId }, async (tx) => {
    const [city] = await tx<{ currency: string; name: string }[]>`
      select co.currency_code as currency, c.name from geo.cities c
      join geo.regions r on r.id = c.region_id join geo.countries co on co.code = r.country_code
      where c.id = ${cityId} for update of c`;
    if (!city) throw NotFoundError("city");

    const before = await loadActiveRuleSet(tx, cityId);
    await tx`
      update pricing.rule_sets set status = 'retired', effective_to = now()
      where city_id = ${cityId} and service_area_id is null and status = 'active'`;
    const [{ next } = { next: 1 }] = await tx<{ next: number }[]>`
      select coalesce(max(version), 0) + 1 as next from pricing.rule_sets where city_id = ${cityId} and name = 'Standard delivery'`;
    const [set] = await tx<{ id: string }[]>`
      insert into pricing.rule_sets (city_id, name, version, currency, status, effective_from, created_by, rider_share_bps)
      values (${cityId}, 'Standard delivery', ${next}, ${city.currency}, 'active', now(), ${actor.userId}, ${riderShareBps})
      returning id`;
    const rules = rulesFromSettings(settings);
    for (const [position, r] of rules.entries()) {
      await tx`
        insert into pricing.rules (rule_set_id, kind, priority, size_class, amount_minor, basis_points, position)
        values (${set!.id}, ${r.kind}, ${r.priority ?? null}, ${r.sizeClass ?? null}, ${r.amountMinor}, ${r.basisPoints}, ${position})`;
    }

    const beforeSettings = before ? settingsFromRules(before.rules) : null;
    await recordAudit(tx, {
      actorId: actor.userId,
      organizationId: null,
      action: "pricing.updated",
      resourceType: "city",
      resourceId: cityId,
      ...(beforeSettings && before ? { before: { ...(settingsJson(beforeSettings, city.currency) as object), riderSharePercent: before.riderShareBps / 100 } } : {}),
      after: { ...(settingsJson(settings, city.currency) as object), riderSharePercent: riderShareBps / 100 },
    });
    await emitEvent(tx, { type: "pricing.updated", aggregateType: "city", aggregateId: cityId, organizationId: null, payload: { version: next } });
    return { version: next };
  });
}
