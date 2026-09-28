import { describe, expect, it } from "vitest";
import { formatPhoneNational, normalizePhone } from "./index";

describe("Nigerian phone numbers", () => {
  it.each([
    ["0803 123 4567", "+2348031234567"],
    ["08031234567", "+2348031234567"],
    ["+234 803 123 4567", "+2348031234567"],
    ["2348031234567", "+2348031234567"],
    ["(0803)-123-4567", "+2348031234567"],
    ["8031234567", "+2348031234567"],
  ])("%s -> %s", (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });

  it.each(["", "12345", "+44 7911 123456", "0803123456", "080312345678", "0803-abc-4567", "+234 0803 123 4567"])(
    "rejects %j",
    (raw) => {
      expect(normalizePhone(raw)).toBeNull();
    },
  );

  it("formats for display", () => {
    expect(formatPhoneNational("+2348031234567")).toBe("0803 123 4567");
  });
});
