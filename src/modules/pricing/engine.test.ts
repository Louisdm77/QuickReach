import { describe, expect, it } from "vitest";
import { type PricingRule, priceDelivery, type QuoteFacts, rulesFromSettings, settingsFromRules, billableTenthsOfKm, estimatedRoadDistanceM, inTimeWindow } from "./index";

const naira = (n: number) => BigInt(n * 100);

const settings = {
  baseFeeMinor: naira(500),
  perKmMinor: naira(150),
  minimumMinor: naira(1000),
  maximumMinor: naira(6000),
  expressSurchargeMinor: naira(700),
  largeSurchargeMinor: naira(400),
  bulkySurchargeMinor: null,
};
const rules = rulesFromSettings(settings);
const facts: QuoteFacts = {
  currency: "NGN",
  distanceM: 5_000,
  sizeClass: "small",
  priority: "standard",
  vehicleType: "motorcycle",
  dropoffZoneId: null,
  localTime: "14:00",
};

describe("delivery pricing", () => {
  it("prices base + distance", () => {
    const q = priceDelivery(rules, facts);
    // 500 + 5.0 km x 150 = 1,250
    expect(q.deliveryFee.amountMinor).toBe(naira(1250));
    expect(q.billableKm).toBe("5.0");
    expect(q.lines.map((l) => l.kind)).toEqual(["base_fee", "per_km"]);
  });

  it("bills per started 100 m", () => {
    expect(billableTenthsOfKm(5_001)).toBe(51n);
    expect(billableTenthsOfKm(0)).toBe(0n);
    expect(priceDelivery(rules, { ...facts, distanceM: 5_049 }).deliveryFee.amountMinor).toBe(naira(1265));
  });

  it("tops up short trips to the minimum and caps long ones", () => {
    const short = priceDelivery(rules, { ...facts, distanceM: 1_000 });
    expect(short.deliveryFee.amountMinor).toBe(naira(1000));
    expect(short.lines.at(-1)?.kind).toBe("minimum_charge");
    const long = priceDelivery(rules, { ...facts, distanceM: 60_000 });
    expect(long.deliveryFee.amountMinor).toBe(naira(6000));
    expect(long.lines.at(-1)?.kind).toBe("maximum_charge");
  });

  it("adds express and size surcharges only when they apply", () => {
    const q = priceDelivery(rules, { ...facts, priority: "express", sizeClass: "large" });
    expect(q.deliveryFee.amountMinor).toBe(naira(1250 + 700 + 400));
    expect(priceDelivery(rules, { ...facts, sizeClass: "bulky" }).deliveryFee.amountMinor).toBe(naira(1250));
  });

  it("lines always add up to the total", () => {
    for (const distanceM of [0, 700, 3_333, 12_345, 99_999]) {
      const q = priceDelivery(rules, { ...facts, distanceM, priority: "express" });
      const sum = q.lines.reduce((s, l) => s + l.amount.amountMinor, 0n);
      expect(sum).toBe(q.total.amountMinor);
    }
  });

  it("applies vehicle multipliers, late-hour windows and service fees", () => {
    const extra: PricingRule[] = [
      ...rules,
      { kind: "vehicle_multiplier", vehicleType: "car", basisPoints: 15_000, amountMinor: null },
      { kind: "time_window_surcharge", startsAtLocal: "21:00", endsAtLocal: "06:00", amountMinor: naira(300), basisPoints: null },
      { kind: "service_fee", basisPoints: 500, amountMinor: null },
    ];
    const car = priceDelivery(extra, { ...facts, vehicleType: "car" });
    expect(car.deliveryFee.amountMinor).toBe(naira(1875)); // 1,250 x 1.5
    expect(car.serviceFee.amountMinor).toBe(9375n); // 5% of 1,875
    const late = priceDelivery(extra, { ...facts, localTime: "23:30" });
    expect(late.deliveryFee.amountMinor).toBe(naira(1550));
    expect(inTimeWindow("05:59", "21:00", "06:00")).toBe(true);
    expect(inTimeWindow("06:00", "21:00", "06:00")).toBe(false);
  });

  it("refuses rule sets without a base fee and bad distances", () => {
    expect(() => priceDelivery([], facts)).toThrow(/base fee/);
    expect(() => priceDelivery(rules, { ...facts, distanceM: -1 })).toThrow();
    expect(() => priceDelivery(rules, { ...facts, distanceM: Number.NaN })).toThrow();
  });

  it("round-trips the simple settings the admin screen edits", () => {
    expect(settingsFromRules(rules)).toEqual({ ...settings, serviceFeeMinor: null, serviceFeeBps: null });
    expect(settingsFromRules(rulesFromSettings({ ...settings, serviceFeeMinor: naira(100) }))).toEqual({ ...settings, serviceFeeMinor: naira(100), serviceFeeBps: null });
    expect(settingsFromRules(rulesFromSettings({ ...settings, serviceFeeBps: 500 }))).toEqual({ ...settings, serviceFeeMinor: null, serviceFeeBps: 500 });
    expect(settingsFromRules([])).toBeNull();
  });

  it("adds the service fee on top, as its own line, without changing the delivery fee", () => {
    const plain = priceDelivery(rules, facts);
    const withFee = priceDelivery(rulesFromSettings({ ...settings, serviceFeeMinor: naira(100) }), facts);
    expect(withFee.deliveryFee.amountMinor).toBe(plain.deliveryFee.amountMinor); // what the rider's share is worked out from
    expect(withFee.serviceFee.amountMinor).toBe(naira(100));
    expect(withFee.total.amountMinor).toBe(plain.total.amountMinor + naira(100));
    expect(withFee.lines.at(-1)).toMatchObject({ kind: "service_fee", label: "Service fee" });
    expect(plain.lines.some((l) => l.kind === "service_fee")).toBe(false);
    // No fee set, or zero: no rule and no line.
    expect(rulesFromSettings({ ...settings, serviceFeeMinor: 0n }).some((r) => r.kind === "service_fee")).toBe(false);
  });

  it("estimates road distance from straight-line distance", () => {
    expect(estimatedRoadDistanceM(10_000)).toBe(13_500);
  });
});
