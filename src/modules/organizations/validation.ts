import { z } from "zod";
import { normalizePhone } from "@/platform/phone";

const text = (min: number, max: number, message: string) => z.string().trim().min(min, message).max(max, `Use at most ${max} characters.`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((v) => (v.length === 0 ? null : v));

export const phoneSchema = z
  .string()
  .transform((v, ctx) => {
    const normalized = normalizePhone(v);
    if (!normalized) {
      ctx.addIssue({ code: "custom", message: "Enter a valid Nigerian phone number, for example 0803 123 4567." });
      return z.NEVER;
    }
    return normalized;
  });

/** A map pin. Latitude/longitude come from the device GPS or a pasted map location. */
export const locationSchema = z.object({
  latitude: z.coerce.number({ message: "Set the location on the map first." }).min(-90).max(90),
  longitude: z.coerce.number({ message: "Set the location on the map first." }).min(-180).max(180),
  accuracyM: z.coerce.number().int().min(0).max(100_000).nullable().catch(null),
});

export const branchSchema = z
  .object({
    branchName: text(2, 80, "Name this branch, for example \"Bodija\" or \"Main shop\"."),
    cityId: z.uuid("Choose a city."),
    line1: text(3, 300, "Enter the street or area address."),
    area: optionalText(120),
    landmark: text(3, 200, "Add a landmark riders can find, for example \"opposite Bodija Market\"."),
    phone: phoneSchema,
  })
  .and(locationSchema);

export const registerBusinessSchema = z
  .object({
    businessName: text(2, 120, "Enter your business name.").refine((n) => !/[<>]/.test(n), "Names cannot contain < or >."),
    vendorType: z.string().regex(/^[a-z_]+$/, "Choose the kind of business."),
    sellsOnMarketplace: z.boolean(),
    usesLogistics: z.boolean(),
  })
  .and(branchSchema)
  .refine((v) => v.sellsOnMarketplace || v.usesLogistics, {
    path: ["usesLogistics"],
    message: "Choose at least one way to use QuickReach.",
  });

export type RegisterBusinessInput = z.infer<typeof registerBusinessSchema>;
export type BranchInput = z.infer<typeof branchSchema>;

export const reviewDecisionSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    note: optionalText(1000),
  })
  .refine((v) => v.decision === "approve" || (v.note !== null && v.note.length >= 5), {
    path: ["note"],
    message: "Explain why, so the applicant knows what to fix.",
  });

/** URL-safe identifier from a name: "Mama Put Kitchen & Co." -> "mama-put-kitchen-co". */
export function slugify(name: string, maxLength = 40): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return slug.length >= 3 ? slug : `business${slug ? `-${slug}` : ""}`;
}
