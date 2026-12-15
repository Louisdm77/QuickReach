import { describe, expect, it } from "vitest";
import { redactPath } from "./index";

describe("redactPath", () => {
  it("keeps only the last 4 digits of a bank account number", () => {
    expect(redactPath("/bank/resolve?account_number=2007527838&bank_code=50211")).toBe("/bank/resolve?account_number=******7838&bank_code=50211");
  });

  it("leaves other paths alone", () => {
    expect(redactPath("/transfer")).toBe("/transfer");
    expect(redactPath("/bank?country=nigeria&currency=NGN")).toBe("/bank?country=nigeria&currency=NGN");
  });
});
