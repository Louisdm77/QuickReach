import { describe, expect, it, vi } from "vitest";

vi.mock("./personal", () => ({ PERSONAL_ORG_SLUG: "personal-sends" }));

describe("deliveryPageFor", async () => {
  const { deliveryPageFor } = await import("./delivery-link");
  const base = { reference: "QD-ABC123", driver_user_id: "rider-user", order_reference: null, org_slug: "personal-sends" };

  it("sends the rider to their job screen", () => {
    expect(deliveryPageFor("rider-user", { ...base, order_reference: "QR-1" })).toBe("/rider");
  });
  it("sends a shop customer to their order", () => {
    expect(deliveryPageFor("customer", { ...base, order_reference: "QR-1", org_slug: "amala-spot" })).toBe("/orders/QR-1");
  });
  it("sends a business to its own delivery page, never the personal send page", () => {
    expect(deliveryPageFor("owner", { ...base, org_slug: "amala-spot" })).toBe("/business/amala-spot/deliveries/QD-ABC123");
  });
  it("sends a personal sender to their send", () => {
    expect(deliveryPageFor("sender", base)).toBe("/send/QD-ABC123");
  });
});
