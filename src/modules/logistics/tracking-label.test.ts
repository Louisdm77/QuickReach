import { describe, expect, it } from "vitest";
import { publicDropoffArea } from "./tracking-label";

describe("public tracking drop-off label", () => {
  it("shows the locality when available", () => {
    expect(publicDropoffArea("Bodija")).toBe("Bodija");
  });

  it("uses a generic label when the area is missing or blank", () => {
    expect(publicDropoffArea(null)).toBe("your saved address");
    expect(publicDropoffArea(undefined)).toBe("your saved address");
    expect(publicDropoffArea("   ")).toBe("your saved address");
  });
});
