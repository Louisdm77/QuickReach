import { z } from "zod";
import { phoneSchema } from "@/modules/organizations";

export const VEHICLE_TYPES = ["bicycle", "motorcycle", "tricycle", "car", "van", "truck"] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const VEHICLE_LABELS: Record<VehicleType, string> = {
  bicycle: "Bicycle",
  motorcycle: "Motorcycle (okada)",
  tricycle: "Tricycle (keke)",
  car: "Car",
  van: "Van",
  truck: "Truck",
};

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((v) => (v.length === 0 ? null : v));

/** Nigerian plates look like "ABC-123DE"; accept spacing and dash variations, store uppercase without spaces. */
export const plateSchema = z
  .string()
  .trim()
  .transform((p) => p.toUpperCase().replace(/\s+/g, "").replace(/_/g, "-"))
  .pipe(z.string().regex(/^[A-Z0-9-]{5,12}$/, "Enter the plate number as it appears on the vehicle, for example ABC-123DE."));

export const riderApplicationSchema = z.object({
  phone: phoneSchema,
  cityId: z.uuid("Choose the city you will ride in."),
  vehicleType: z.enum(VEHICLE_TYPES, { message: "Choose your vehicle type." }),
  plateNumber: plateSchema,
  make: optionalText(40),
  model: optionalText(40),
  color: optionalText(30),
});

export type RiderApplicationInput = z.infer<typeof riderApplicationSchema>;

export const riderReviewSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    note: optionalText(1000),
    checkedInPerson: z.boolean(),
  })
  .refine((v) => v.decision === "reject" || v.checkedInPerson, {
    path: ["checkedInPerson"],
    message: "Confirm you have checked the rider's ID and vehicle papers before approving.",
  })
  .refine((v) => v.decision === "approve" || (v.note !== null && v.note.length >= 5), {
    path: ["note"],
    message: "Explain why, so the rider knows what to fix.",
  });
