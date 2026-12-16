import {
  add,
  applyBasisPoints,
  clamp,
  type CurrencyCode,
  divideRounded,
  type Money,
  money,
  subtract,
  zero,
} from "@/platform/money";

/**
 * Delivery pricing engine (constitution section 22).
 *
 * Pure and deterministic: given a rule set and the facts of one delivery it
 * returns the fee and an itemised breakdown, so every price can be explained
 * and re-checked later. The server is the only place this runs for real
 * quotes; the browser never computes a price that is trusted.
 */
export const RULE_KINDS = [
  "base_fee",
  "per_km",
  "size_surcharge",
  "priority_surcharge",
  "zone_surcharge",
  "time_window_surcharge",
  "vehicle_multiplier",
  "minimum_charge",
  "maximum_charge",
  "service_fee",
] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

export type SizeClass = "envelope" | "small" | "medium" | "large" | "bulky";
export type Priority = "standard" | "express" | "scheduled";

export type PricingRule = {
  kind: RuleKind;
  /** Fixed amount (minor units). Exactly one of amountMinor / basisPoints is set. */
  amountMinor: bigint | null;
  /** Rate in basis points (10000 = 100%). Used by vehicle_multiplier and service_fee. */
  basisPoints: number | null;
  zoneId?: string | null;
  vehicleType?: string | null;
  priority?: Priority | null;
  sizeClass?: SizeClass | null;
  /** Local "HH:MM" window; end before start means it crosses midnight. */
  startsAtLocal?: string | null;
  endsAtLocal?: string | null;
};

export type QuoteFacts = {
  currency: CurrencyCode;
  distanceM: number;
  sizeClass: SizeClass;
  priority: Priority;
  vehicleType: string;
  dropoffZoneId: string | null;
  /** Local time at pickup, "HH:MM". */
  localTime: string;
};

export type QuoteLine = { kind: RuleKind; label: string; amount: Money };

export type Quote = {
  deliveryFee: Money;
  serviceFee: Money;
  total: Money;
  lines: QuoteLine[];
  billableKm: string;
};

export class PricingError extends Error {
  override name = "PricingError";
}

const SIZE_LABEL: Record<SizeClass, string> = {
  envelope: "Envelope",
  small: "Small package",
  medium: "Medium package",
  large: "Large package",
  bulky: "Bulky item",
};

function minutesOf(hhmm: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) throw new PricingError(`invalid time "${hhmm}"`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function inTimeWindow(time: string, start: string, end: string): boolean {
  const t = minutesOf(time);
  const s = minutesOf(start);
  const e = minutesOf(end);
  return s <= e ? t >= s && t < e : t >= s || t < e;
}

function matches(rule: PricingRule, facts: QuoteFacts): boolean {
  if (rule.vehicleType && rule.vehicleType !== facts.vehicleType) return false;
  if (rule.priority && rule.priority !== facts.priority) return false;
  if (rule.sizeClass && rule.sizeClass !== facts.sizeClass) return false;
  if (rule.zoneId && rule.zoneId !== facts.dropoffZoneId) return false;
  if (rule.startsAtLocal && rule.endsAtLocal && !inTimeWindow(facts.localTime, rule.startsAtLocal, rule.endsAtLocal)) return false;
  return true;
}

function amountOf(rule: PricingRule, currency: CurrencyCode): Money {
  if (rule.amountMinor === null) throw new PricingError(`${rule.kind} needs an amount`);
  return money(rule.amountMinor, currency);
}

/**
 * Distance is billed per started 100 m (0.1 km), so a price never depends on
 * GPS jitter of a few metres.
 */
export function billableTenthsOfKm(distanceM: number): bigint {
  if (!Number.isFinite(distanceM) || distanceM < 0) throw new PricingError("distance must be a non-negative number");
  return BigInt(Math.ceil(Math.round(distanceM) / 100));
}

export function priceDelivery(rules: readonly PricingRule[], facts: QuoteFacts): Quote {
  const c = facts.currency;
  const applicable = rules.filter((r) => matches(r, facts));
  const lines: QuoteLine[] = [];
  const tenths = billableTenthsOfKm(facts.distanceM);
  const billableKm = `${tenths / 10n}.${tenths % 10n}`;

  const bases = applicable.filter((r) => r.kind === "base_fee");
  if (bases.length === 0) throw new PricingError("rule set has no base fee");
  for (const r of bases) lines.push({ kind: "base_fee", label: "Base fee", amount: amountOf(r, c) });

  for (const r of applicable.filter((x) => x.kind === "per_km")) {
    // per-km price × tenths of km / 10, rounded half-up to the kobo.
    const perKm = amountOf(r, c);
    const amount = money(divideRounded(perKm.amountMinor * tenths, 10n, "half_up"), c);
    lines.push({ kind: "per_km", label: `Distance (${billableKm} km)`, amount });
  }

  for (const r of applicable.filter((x) => x.kind === "size_surcharge")) {
    lines.push({ kind: "size_surcharge", label: SIZE_LABEL[facts.sizeClass], amount: amountOf(r, c) });
  }
  for (const r of applicable.filter((x) => x.kind === "priority_surcharge")) {
    lines.push({ kind: "priority_surcharge", label: facts.priority === "express" ? "Express" : "Scheduled", amount: amountOf(r, c) });
  }
  for (const r of applicable.filter((x) => x.kind === "zone_surcharge")) {
    lines.push({ kind: "zone_surcharge", label: "Area surcharge", amount: amountOf(r, c) });
  }
  for (const r of applicable.filter((x) => x.kind === "time_window_surcharge")) {
    lines.push({ kind: "time_window_surcharge", label: "Late hours", amount: amountOf(r, c) });
  }

  let fee = lines.reduce((acc, l) => add(acc, l.amount), zero(c));

  for (const r of applicable.filter((x) => x.kind === "vehicle_multiplier")) {
    if (r.basisPoints === null) throw new PricingError("vehicle_multiplier needs basis points");
    const adjusted = applyBasisPoints(fee, r.basisPoints);
    lines.push({ kind: "vehicle_multiplier", label: `Vehicle (${facts.vehicleType})`, amount: subtract(adjusted, fee) });
    fee = adjusted;
  }

  const floor = applicable.find((x) => x.kind === "minimum_charge");
  const ceiling = applicable.find((x) => x.kind === "maximum_charge");
  const clamped = clamp(fee, floor ? amountOf(floor, c) : undefined, ceiling ? amountOf(ceiling, c) : undefined);
  if (clamped.amountMinor !== fee.amountMinor) {
    const isMin = clamped.amountMinor > fee.amountMinor;
    lines.push({ kind: isMin ? "minimum_charge" : "maximum_charge", label: isMin ? "Minimum charge top-up" : "Maximum charge cap", amount: subtract(clamped, fee) });
    fee = clamped;
  }

  let serviceFee = zero(c);
  for (const r of applicable.filter((x) => x.kind === "service_fee")) {
    const part = r.basisPoints !== null ? applyBasisPoints(fee, r.basisPoints) : amountOf(r, c);
    serviceFee = add(serviceFee, part);
  }
  if (serviceFee.amountMinor > 0n) lines.push({ kind: "service_fee", label: "Service fee", amount: serviceFee });

  if (fee.amountMinor < 0n) throw new PricingError("delivery fee cannot be negative");
  return { deliveryFee: fee, serviceFee, total: add(fee, serviceFee), lines, billableKm };
}

/**
 * Straight-line distance is shorter than the road. Until a routing provider is
 * connected, quotes use straight-line distance × this factor, and say so.
 */
export const ROAD_DISTANCE_FACTOR_BPS = 13_500;

export function estimatedRoadDistanceM(straightLineM: number): number {
  return Math.round((straightLineM * ROAD_DISTANCE_FACTOR_BPS) / 10_000);
}

/** Simple settings the operations team edits, turned into rules. */
export type SimplePriceSettings = {
  baseFeeMinor: bigint;
  perKmMinor: bigint;
  minimumMinor: bigint;
  maximumMinor: bigint | null;
  expressSurchargeMinor: bigint | null;
  largeSurchargeMinor: bigint | null;
  bulkySurchargeMinor: bigint | null;
  /** Percentage of the delivery fee charged by Dehlivar (basis points; 500 = 5%). */
  serviceFeeBps?: number | null;
  /** Legacy fixed fee, retained for old rule sets. */
  serviceFeeMinor?: bigint | null;
};

export function rulesFromSettings(s: SimplePriceSettings): PricingRule[] {
  const rules: PricingRule[] = [
    { kind: "base_fee", amountMinor: s.baseFeeMinor, basisPoints: null },
    { kind: "per_km", amountMinor: s.perKmMinor, basisPoints: null },
    { kind: "minimum_charge", amountMinor: s.minimumMinor, basisPoints: null },
  ];
  if (s.maximumMinor !== null) rules.push({ kind: "maximum_charge", amountMinor: s.maximumMinor, basisPoints: null });
  if (s.expressSurchargeMinor !== null) rules.push({ kind: "priority_surcharge", priority: "express", amountMinor: s.expressSurchargeMinor, basisPoints: null });
  if (s.largeSurchargeMinor !== null) rules.push({ kind: "size_surcharge", sizeClass: "large", amountMinor: s.largeSurchargeMinor, basisPoints: null });
  if (s.bulkySurchargeMinor !== null) rules.push({ kind: "size_surcharge", sizeClass: "bulky", amountMinor: s.bulkySurchargeMinor, basisPoints: null });
  if (s.serviceFeeBps && s.serviceFeeBps > 0) rules.push({ kind: "service_fee", amountMinor: null, basisPoints: s.serviceFeeBps });
  else if (s.serviceFeeMinor) rules.push({ kind: "service_fee", amountMinor: s.serviceFeeMinor, basisPoints: null });
  return rules;
}

export function settingsFromRules(rules: readonly PricingRule[]): SimplePriceSettings | null {
  const find = (kind: RuleKind, extra: (r: PricingRule) => boolean = () => true) => rules.find((r) => r.kind === kind && extra(r))?.amountMinor ?? null;
  const base = find("base_fee");
  const perKm = find("per_km");
  const minimum = find("minimum_charge");
  if (base === null || perKm === null || minimum === null) return null;
  return {
    baseFeeMinor: base,
    perKmMinor: perKm,
    minimumMinor: minimum,
    maximumMinor: find("maximum_charge"),
    expressSurchargeMinor: find("priority_surcharge", (r) => r.priority === "express"),
    largeSurchargeMinor: find("size_surcharge", (r) => r.sizeClass === "large"),
    bulkySurchargeMinor: find("size_surcharge", (r) => r.sizeClass === "bulky"),
    serviceFeeMinor: rules.find((r) => r.kind === "service_fee" && r.basisPoints === null)?.amountMinor ?? null,
    serviceFeeBps: rules.find((r) => r.kind === "service_fee" && r.basisPoints !== null)?.basisPoints ?? null,
  };
}

