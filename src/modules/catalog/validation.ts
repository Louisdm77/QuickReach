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
  /** Marked "sold out": still shown, but can't be ordered. */
  soldOut: z.boolean().optional(),
  /** Options, one per line: "Large, 3000". Checked on the server. */
  options: z.string().max(1000, "That's too many options.").optional(),
});
export type ProductInput = z.infer<typeof productSchema>;

export const PRODUCT_SIZES = [
  { value: "envelope", label: "Envelope or documents" },
  { value: "small", label: "Small (fits in a bag)" },
  { value: "medium", label: "Medium (a carton)" },
  { value: "large", label: "Large (needs the carrier box)" },
] as const;
