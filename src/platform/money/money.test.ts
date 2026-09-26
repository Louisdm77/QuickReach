import { describe, expect, it } from "vitest";
import {
  add,
  allocate,
  applyBasisPoints,
  clamp,
  divideRounded,
  format,
  fromDto,
  money,
  MoneyError,
  multiplyByInteger,
  parseMajor,
  subtract,
  sum,
  toDto,
  toMajorString,
} from "./index";

const ngn = (kobo: number | bigint) => money(kobo, "NGN");

describe("money construction", () => {
  it("rejects fractional minor units", () => {
    expect(() => money(10.5, "NGN")).toThrow(MoneyError);
  });

  it("rejects unknown currencies", () => {
    // @ts-expect-error deliberately invalid currency for the test
    expect(() => money(1, "ABC")).toThrow(MoneyError);
  });

  it("parses major-unit strings exactly", () => {
    expect(parseMajor("12,500.50", "NGN").amountMinor).toBe(1_250_050n);
    expect(parseMajor("0.1", "NGN").amountMinor).toBe(10n);
    expect(parseMajor("-3", "NGN").amountMinor).toBe(-300n);
    expect(parseMajor("500", "XOF").amountMinor).toBe(500n);
  });

  it("rejects too many decimal places and garbage", () => {
    expect(() => parseMajor("1.005", "NGN")).toThrow(MoneyError);
    expect(() => parseMajor("1.5", "XOF")).toThrow(MoneyError);
    expect(() => parseMajor("12a", "NGN")).toThrow(MoneyError);
  });
});

describe("arithmetic", () => {
  it("avoids floating point error (0.1 + 0.2)", () => {
    expect(add(parseMajor("0.1", "NGN"), parseMajor("0.2", "NGN")).amountMinor).toBe(30n);
  });

  it("refuses to mix currencies", () => {
    expect(() => add(ngn(1), money(1, "USD"))).toThrow(/currency mismatch/);
    expect(() => subtract(ngn(1), money(1, "USD"))).toThrow(/currency mismatch/);
  });

  it("handles very large totals without precision loss", () => {
    const big = ngn(9_007_199_254_740_991n);
    expect(add(big, big).amountMinor).toBe(18_014_398_509_481_982n);
  });

  it("sums and multiplies", () => {
    expect(sum([ngn(100), ngn(250), ngn(-50)], "NGN").amountMinor).toBe(300n);
    expect(sum([], "NGN").amountMinor).toBe(0n);
    expect(multiplyByInteger(ngn(1_250), 3).amountMinor).toBe(3_750n);
    expect(() => multiplyByInteger(ngn(1), 1.5)).toThrow(MoneyError);
  });
});

describe("rounding", () => {
  it.each([
    [5n, 2n, "half_up", 3n],
    [5n, 2n, "half_even", 2n],
    [7n, 2n, "half_even", 4n],
    [5n, 2n, "down", 2n],
    [5n, 2n, "up", 3n],
    [-5n, 2n, "half_up", -3n],
    [-5n, 2n, "down", -2n],
    [4n, 2n, "up", 2n],
  ] as const)("divideRounded(%s, %s, %s) = %s", (n, d, mode, expected) => {
    expect(divideRounded(n, d, mode)).toBe(expected);
  });

  it("applies basis-point rates (7.5% VAT on ₦1,999.99)", () => {
    // 199999 * 750 / 10000 = 14999.925 -> 15000 kobo half-up
    expect(applyBasisPoints(ngn(199_999), 750).amountMinor).toBe(15_000n);
    expect(applyBasisPoints(ngn(199_999), 750, "down").amountMinor).toBe(14_999n);
  });

  it("clamps to minimum and maximum charges", () => {
    expect(clamp(ngn(50_000), ngn(80_000), ngn(500_000)).amountMinor).toBe(80_000n);
    expect(clamp(ngn(900_000), ngn(80_000), ngn(500_000)).amountMinor).toBe(500_000n);
    expect(clamp(ngn(100_000)).amountMinor).toBe(100_000n);
  });
});

describe("allocate", () => {
  it("always adds back to the original total", () => {
    const parts = allocate(ngn(100), [1, 1, 1]);
    expect(parts.map((p) => p.amountMinor)).toEqual([34n, 33n, 33n]);
    expect(sum(parts, "NGN").amountMinor).toBe(100n);
  });

  it("splits by weight and handles negatives", () => {
    const parts = allocate(ngn(-1_000), [3, 7]);
    expect(parts.map((p) => p.amountMinor)).toEqual([-300n, -700n]);
  });

  it("rejects invalid weights", () => {
    expect(() => allocate(ngn(1), [])).toThrow(MoneyError);
    expect(() => allocate(ngn(1), [0, 0])).toThrow(MoneyError);
    expect(() => allocate(ngn(1), [1.5])).toThrow(MoneyError);
  });
});

describe("formatting and wire format", () => {
  it("renders exact decimal strings", () => {
    expect(toMajorString(ngn(1_250_050))).toBe("12500.50");
    expect(toMajorString(ngn(5))).toBe("0.05");
    expect(toMajorString(ngn(-5))).toBe("-0.05");
    expect(toMajorString(money(500, "XOF"))).toBe("500");
  });

  it("formats naira for display", () => {
    expect(format(ngn(1_250_000))).toMatch(/12,500\.00/);
    expect(format(ngn(1_250_000), "en-NG", { hideZeroMinor: true })).not.toMatch(/\.00/);
    expect(format(ngn(1_250_000))).toContain("₦");
  });

  it("round-trips through the DTO without precision loss", () => {
    const original = ngn(123_456_789_012_345n);
    expect(fromDto(toDto(original))).toEqual(original);
    expect(() => fromDto({ amount_minor: "1.5", currency: "NGN" })).toThrow(MoneyError);
    expect(() => fromDto({ amount_minor: "1", currency: "ABC" })).toThrow(MoneyError);
  });
});
