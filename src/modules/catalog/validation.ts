import { z } from "zod";

/** What a business types for a product. Prices are in naira (major units) on the form. */
export const productSchema = z.object({
  name: z.string().trim().min(2, "Give the product a name.").max(120, "Keep the name under 120 characters."),
  description: z
    .string()
    .trim()
    .max(500, "Keep the description under 500 characters.")
    .transform((v) => (v === "" ? null : v))
    .nullable(),
  price: z.string().trim().regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter a price in naira, for example 2500."),
  sizeClass: z.enum(["envelope", "small", "medium", "large"]),
  active: z.boolean(),
  /** Extra choices with their own price, typed one per line: "Large, 3500". Empty = no choices. */
  options: z
    .string()
    .max(1000, "Too many options.")
    .optional()
    .transform((text, ctx) => {
      const result = parseOptionLines(text ?? "");
      if ("error" in result) {
        ctx.addIssue({ code: "custom", message: result.error });
        return z.NEVER;
      }
      return result.options;
    }),
});
export type ProductInput = z.infer<typeof productSchema>;

export const MAX_PRODUCT_OPTIONS = 10;
const PRICE = /^\d{1,9}(\.\d{1,2})?$/;

/**
 * Reads the options box: one choice per line, the name then a comma and its
 * price in naira ("Large, 3500"). Blank lines are skipped; commas inside the
 * price ("3,500") are allowed because the price is the last part.
 */
export function parseOptionLines(text: string): { options: { name: string; price: string }[] } | { error: string } {
  const options: { name: string; price: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const match = /^(.*?)[,:\s]+₦?\s*([\d,]+(?:\.\d{1,2})?)$/.exec(line);
    const name = match?.[1]?.trim() ?? "";
    const price = (match?.[2] ?? "").replaceAll(",", "");
    if (!match || !name || !PRICE.test(price)) return { error: `Write each option as a name, a comma, then its price. For example "Large, 3500". Check: "${line.slice(0, 40)}"` };
    if (name.length > 40) return { error: `Keep option names short (under 40 characters): "${name.slice(0, 40)}..."` };
    if (/^(default|regular)$/i.test(name)) return { error: `"${name}" is used for the main price. Give this option another name.` };
    if (options.some((o) => o.name.toLowerCase() === name.toLowerCase())) return { error: `"${name}" is listed twice.` };
    options.push({ name, price });
  }
  if (options.length > MAX_PRODUCT_OPTIONS) return { error: `You can add up to ${MAX_PRODUCT_OPTIONS} options.` };
  return { options };
}

export const PRODUCT_SIZES = [
  { value: "envelope", label: "Envelope or documents" },
  { value: "small", label: "Small (fits in a bag)" },
  { value: "medium", label: "Medium (a carton)" },
  { value: "large", label: "Large (needs the carrier box)" },
] as const;
