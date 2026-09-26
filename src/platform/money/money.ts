import { type CurrencyCode, isCurrencyCode, minorUnitsOf } from "./currency";

/**
 * Money is an integer count of minor units (kobo for NGN) plus a currency.
 * There is no floating-point anywhere in this file (constitution section 23).
 *
 * Instances are immutable. Every operation checks currencies match.
 */
export type Money = Readonly<{ amountMinor: bigint; currency: CurrencyCode }>;

export type RoundingMode = "half_up" | "half_even" | "down" | "up";

export class MoneyError extends Error {
  override name = "MoneyError";
}

export function money(amountMinor: bigint | number, currency: CurrencyCode): Money {
  if (typeof amountMinor === "number" && !Number.isSafeInteger(amountMinor)) {
    throw new MoneyError(`amount must be an integer number of minor units, got ${amountMinor}`);
  }
  if (!isCurrencyCode(currency)) throw new MoneyError(`unsupported currency ${String(currency)}`);
  return Object.freeze({ amountMinor: BigInt(amountMinor), currency });
}

export const zero = (currency: CurrencyCode): Money => money(0n, currency);

/**
 * Parse a decimal string in major units ("12500", "12,500.50") into Money.
 * Used for human input only. Rejects more decimal places than the currency has.
 */
export function parseMajor(input: string, currency: CurrencyCode): Money {
  const cleaned = input.trim().replaceAll(",", "");
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) throw new MoneyError(`not a valid amount: "${input}"`);
  const [, sign, whole = "0", fraction = ""] = match;
  const exponent = minorUnitsOf(currency);
  if (fraction.length > exponent) {
    throw new MoneyError(`${currency} allows at most ${exponent} decimal places`);
  }
  const minor = BigInt(whole) * 10n ** BigInt(exponent) + BigInt(fraction.padEnd(exponent, "0") || "0");
  return money(sign ? -minor : minor, currency);
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new MoneyError(`currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

export function add(a: Money, ...rest: Money[]): Money {
  let total = a.amountMinor;
  for (const m of rest) {
    assertSameCurrency(a, m);
    total += m.amountMinor;
  }
  return money(total, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amountMinor - b.amountMinor, a.currency);
}

export function negate(a: Money): Money {
  return money(-a.amountMinor, a.currency);
}

export function sum(items: readonly Money[], currency: CurrencyCode): Money {
  return items.reduce((acc, m) => add(acc, m), zero(currency));
}

export function multiplyByInteger(a: Money, factor: number | bigint): Money {
  if (typeof factor === "number" && !Number.isSafeInteger(factor)) {
    throw new MoneyError("quantity must be an integer");
  }
  return money(a.amountMinor * BigInt(factor), a.currency);
}

/** Integer division with an explicit rounding mode. Denominator must be positive. */
export function divideRounded(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  if (denominator <= 0n) throw new MoneyError("denominator must be positive");
  const negative = numerator < 0n;
  const n = negative ? -numerator : numerator;
  const q = n / denominator;
  const r = n % denominator;
  let result = q;
  if (r !== 0n) {
    const twice = r * 2n;
    switch (mode) {
      case "down":
        break;
      case "up":
        result = q + 1n;
        break;
      case "half_up":
        if (twice >= denominator) result = q + 1n;
        break;
      case "half_even":
        if (twice > denominator || (twice === denominator && q % 2n === 1n)) result = q + 1n;
        break;
    }
  }
  return negative ? -result : result;
}

/**
 * Apply a rate expressed in basis points (1 bp = 0.01%). 750 bp = 7.5% VAT.
 * Commission, tax and fee rates are always stored as integer basis points.
 */
export function applyBasisPoints(a: Money, basisPoints: number, mode: RoundingMode = "half_up"): Money {
  if (!Number.isSafeInteger(basisPoints)) throw new MoneyError("basis points must be an integer");
  return money(divideRounded(a.amountMinor * BigInt(basisPoints), 10_000n, mode), a.currency);
}

/**
 * Split an amount by integer weights so the parts always add back to the total
 * (largest-remainder method). Used for splitting discounts across order lines.
 */
export function allocate(a: Money, weights: readonly number[]): Money[] {
  if (weights.length === 0) throw new MoneyError("need at least one weight");
  if (weights.some((w) => !Number.isSafeInteger(w) || w < 0)) throw new MoneyError("weights must be non-negative integers");
  const totalWeight = weights.reduce((s, w) => s + BigInt(w), 0n);
  if (totalWeight === 0n) throw new MoneyError("weights must not all be zero");

  const negative = a.amountMinor < 0n;
  const total = negative ? -a.amountMinor : a.amountMinor;
  const shares = weights.map((w) => (total * BigInt(w)) / totalWeight);
  const remainders = weights.map((w, i) => ({ i, r: (total * BigInt(w)) % totalWeight }));
  let leftover = total - shares.reduce((s, x) => s + x, 0n);
  remainders.sort((x, y) => (y.r > x.r ? 1 : y.r < x.r ? -1 : x.i - y.i));
  for (const { i } of remainders) {
    if (leftover === 0n) break;
    shares[i] = (shares[i] ?? 0n) + 1n;
    leftover -= 1n;
  }
  return shares.map((s) => money(negative ? -s : s, a.currency));
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return a.amountMinor < b.amountMinor ? -1 : a.amountMinor > b.amountMinor ? 1 : 0;
}

export const equals = (a: Money, b: Money): boolean => a.currency === b.currency && a.amountMinor === b.amountMinor;
export const isZero = (a: Money): boolean => a.amountMinor === 0n;
export const isNegative = (a: Money): boolean => a.amountMinor < 0n;

export function max(a: Money, b: Money): Money {
  return compare(a, b) >= 0 ? a : b;
}

export function min(a: Money, b: Money): Money {
  return compare(a, b) <= 0 ? a : b;
}

/** Clamp between an optional floor and ceiling (minimum and maximum charges). */
export function clamp(a: Money, floor?: Money, ceiling?: Money): Money {
  let result = a;
  if (floor) result = max(result, floor);
  if (ceiling) result = min(result, ceiling);
  return result;
}

/** Decimal string in major units, e.g. 1250050n NGN -> "12500.50". Exact, no floats. */
export function toMajorString(a: Money): string {
  const exponent = minorUnitsOf(a.currency);
  const negative = a.amountMinor < 0n;
  const abs = (negative ? -a.amountMinor : a.amountMinor).toString().padStart(exponent + 1, "0");
  const whole = exponent === 0 ? abs : abs.slice(0, -exponent);
  const fraction = exponent === 0 ? "" : `.${abs.slice(-exponent)}`;
  return `${negative ? "-" : ""}${whole}${fraction}`;
}

/** Human display, e.g. "₦12,500.50". Locale defaults to Nigerian English. */
export function format(a: Money, locale = "en-NG", options: { hideZeroMinor?: boolean } = {}): string {
  const exponent = minorUnitsOf(a.currency);
  const hideMinor = options.hideZeroMinor === true && a.amountMinor % 10n ** BigInt(exponent) === 0n;
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: a.currency,
    minimumFractionDigits: hideMinor ? 0 : exponent,
    maximumFractionDigits: hideMinor ? 0 : exponent,
  });
  // Intl accepts decimal strings exactly (no float conversion) in modern runtimes.
  return formatter.format(toMajorString(a) as `${number}`);
}

/** JSON-safe wire format. bigint is serialized as a string to avoid precision loss. */
export type MoneyDto = { amount_minor: string; currency: CurrencyCode };

export const toDto = (a: Money): MoneyDto => ({ amount_minor: a.amountMinor.toString(), currency: a.currency });

export function fromDto(dto: { amount_minor: string; currency: string }): Money {
  if (!/^-?\d+$/.test(dto.amount_minor)) throw new MoneyError("amount_minor must be an integer string");
  if (!isCurrencyCode(dto.currency)) throw new MoneyError(`unsupported currency ${dto.currency}`);
  return money(BigInt(dto.amount_minor), dto.currency);
}
