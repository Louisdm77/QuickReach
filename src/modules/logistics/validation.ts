import { z } from "zod";
import { phoneSchema } from "@/modules/organizations";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((v) => (v.length === 0 ? null : v));

export const SIZE_OPTIONS = [
  { value: "envelope", label: "Envelope or documents" },
  { value: "small", label: "Small (fits in a bag)" },
  { value: "medium", label: "Medium (a carton)" },
  { value: "large", label: "Large (needs the carrier box)" },
] as const;

/** What a business types to request a delivery. Prices are never part of it. */
export const deliveryRequestSchema = z.object({
  branchId: z.uuid("Choose the pickup branch."),
  recipientName: z.string().trim().min(2, "Enter the customer's name.").max(80),
  recipientPhone: phoneSchema,
  line1: z.string().trim().min(3, "Enter the delivery address.").max(300),
  area: optionalText(120),
  landmark: z.string().trim().min(3, "Add a landmark the rider can find.").max(200),
  instructions: optionalText(300),
  latitude: z.coerce.number({ message: "Set the delivery location on the map." }).min(-90).max(90),
  longitude: z.coerce.number({ message: "Set the delivery location on the map." }).min(-180).max(180),
  accuracyM: z.coerce.number().int().min(0).max(100_000).nullable().catch(null),
  sizeClass: z.enum(["envelope", "small", "medium", "large"], { message: "Choose the package size." }),
  priority: z.enum(["standard", "express"]).default("standard"),
  packageDescription: optionalText(200),
  externalReference: optionalText(60),
});

export type DeliveryRequestInput = z.infer<typeof deliveryRequestSchema>;

/**
 * New businesses can request deliveries straight away. Until QuickReach
 * verifies them they are limited to this many a day (protects riders from
 * fake jobs); verification removes the limit.
 */
export const UNVERIFIED_DAILY_LIMIT = 5;
