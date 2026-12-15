import { z } from "zod";
import { phoneSchema } from "@/modules/organizations";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .catch(null);

/** What a customer sends at checkout. Prices never come from the browser. */
export const checkoutSchema = z.object({
  shopSlug: z.string().regex(/^[a-z0-9-]{3,48}$/),
  fulfillmentMethod: z.enum(["delivery", "pickup"]).default("delivery"),
  isGift: z.boolean().default(false),
  giftNote: optionalText(240).optional(),
  items: z
    .array(z.object({ variantId: z.uuid(), quantity: z.coerce.number().int().min(1, "At least 1.").max(50, "At most 50 of one item.") }))
    .min(1, "Your cart is empty.")
    .max(30, "At most 30 different items in one order."),
  recipientName: z.string().trim().min(2, "Enter the name of the person receiving the order.").max(80),
  recipientPhone: phoneSchema,
  line1: z.string().trim().min(3, "Enter the delivery address.").max(300),
  area: optionalText(120),
  landmark: z.string().trim().min(3, "Add a landmark the rider can find.").max(200),
  instructions: optionalText(300),
  latitude: z.coerce.number({ message: "Set the delivery location on the map." }).min(-90).max(90),
  longitude: z.coerce.number({ message: "Set the delivery location on the map." }).min(-180).max(180),
  accuracyM: z.coerce.number().int().min(0).max(100_000).nullable().catch(null),
  note: optionalText(300),
  /** The branch the customer chose (needed when the shop has more than one). */
  branchId: z.uuid().nullish().catch(undefined),
});
export type CheckoutInput = z.infer<typeof checkoutSchema>;

export const PREP_TIMES = [10, 20, 30, 45, 60, 90] as const;
