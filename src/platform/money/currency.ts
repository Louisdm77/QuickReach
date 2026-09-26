/**
 * Supported currencies and their minor-unit exponents (ISO 4217).
 * Adding a market means adding a row here, never changing arithmetic.
 */
export const CURRENCIES = {
  NGN: { code: "NGN", minorUnits: 2 },
  GHS: { code: "GHS", minorUnits: 2 },
  KES: { code: "KES", minorUnits: 2 },
  USD: { code: "USD", minorUnits: 2 },
  GBP: { code: "GBP", minorUnits: 2 },
  EUR: { code: "EUR", minorUnits: 2 },
  XOF: { code: "XOF", minorUnits: 0 },
} as const;

export type CurrencyCode = keyof typeof CURRENCIES;

export function isCurrencyCode(value: string): value is CurrencyCode {
  return Object.hasOwn(CURRENCIES, value);
}

export function minorUnitsOf(currency: CurrencyCode): number {
  return CURRENCIES[currency].minorUnits;
}
