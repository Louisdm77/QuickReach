/**
 * Phone number normalisation to E.164 (+2348031234567).
 *
 * People type Nigerian numbers many ways: "0803 123 4567", "+234 803 123 4567",
 * "2348031234567", "(0803)-123-4567". The country's calling code comes from
 * configuration (geo.countries), never hard-coded at the call site.
 */
export type PhoneRules = { callingCode: string; nationalLength: number };

export const NIGERIA: PhoneRules = { callingCode: "+234", nationalLength: 10 };

export function normalizePhone(raw: string, rules: PhoneRules = NIGERIA): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 32) return null;
  if (/[^\d\s()+.-]/.test(trimmed)) return null;
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  const cc = rules.callingCode.replace("+", "");

  let national: string;
  if (hasPlus || (digits.startsWith(cc) && digits.length === cc.length + rules.nationalLength)) {
    if (!digits.startsWith(cc)) return null; // a foreign number
    national = digits.slice(cc.length);
  } else if (digits.startsWith("0") && digits.length === rules.nationalLength + 1) {
    national = digits.slice(1);
  } else if (digits.length === rules.nationalLength) {
    national = digits;
  } else {
    return null;
  }
  if (national.length !== rules.nationalLength || national.startsWith("0")) return null;
  return `${rules.callingCode}${national}`;
}

/** "+2348031234567" -> "0803 123 4567" for display. */
export function formatPhoneNational(e164: string, rules: PhoneRules = NIGERIA): string {
  if (!e164.startsWith(rules.callingCode)) return e164;
  const n = `0${e164.slice(rules.callingCode.length)}`;
  return n.length === 11 ? `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}` : n;
}
