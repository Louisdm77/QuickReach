import { describe, expect, it } from "vitest";
import { isActiveAccountStatus } from "./account-status";

describe("account status authorization", () => {
  it("allows only active accounts", () => {
    expect(isActiveAccountStatus("active")).toBe(true);
    expect(isActiveAccountStatus("suspended")).toBe(false);
    expect(isActiveAccountStatus("deleted")).toBe(false);
    expect(isActiveAccountStatus(null)).toBe(false);
    expect(isActiveAccountStatus(undefined)).toBe(false);
  });
});
