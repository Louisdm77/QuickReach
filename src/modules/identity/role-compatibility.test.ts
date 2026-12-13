import { describe, expect, it } from "vitest";
import { canCombineAccountRoles } from "./role-compatibility";

describe("customer and business account role compatibility", () => {
  it("allows a customer to join a business without replacing the customer profile", () => {
    expect(canCombineAccountRoles("customer", "business")).toBe(true);
    expect(canCombineAccountRoles("business", "customer")).toBe(true);
  });

  it("keeps operating roles exclusive", () => {
    for (const current of ["staff", "business", "rider", "customer"] as const) {
      expect(canCombineAccountRoles(current, current)).toBe(true);
    }
    expect(canCombineAccountRoles("staff", "business")).toBe(false);
    expect(canCombineAccountRoles("rider", "business")).toBe(false);
    expect(canCombineAccountRoles("customer", "rider")).toBe(false);
    expect(canCombineAccountRoles("business", "rider")).toBe(false);
    expect(canCombineAccountRoles(null, "customer")).toBe(true);
  });
});
