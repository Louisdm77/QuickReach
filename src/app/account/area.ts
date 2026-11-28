import type { Area } from "../_components/app-shell";

/** Where each kind of account belongs: the header label, home page and back link. */
export const AREA: Record<"staff" | "business" | "rider" | "customer", { area: Area; home: string; label: string; kind: string }> = {
  staff: { area: "Admin", home: "/ops", label: "Back to admin", kind: "Deliverr admin" },
  business: { area: "Business", home: "/home", label: "Back to your business", kind: "Business" },
  rider: { area: "Rider", home: "/rider", label: "Back to rider page", kind: "Rider" },
  customer: { area: "Shop", home: "/shop", label: "Back to the shop", kind: "Customer" },
};
