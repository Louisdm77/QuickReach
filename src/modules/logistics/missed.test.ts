import { describe, expect, it } from "vitest";
import { returnAllowedAt, RETURN_WAIT_MINUTES } from "./missed";

describe("taking an undelivered package back", () => {
  const at = new Date("2026-10-01T10:00:00Z");
  it("waits for the receiver unless they refused or it's unsafe", () => {
    expect(returnAllowedAt("recipient_unreachable", at).getTime() - at.getTime()).toBe(RETURN_WAIT_MINUTES * 60_000);
    expect(returnAllowedAt("refused", at)).toEqual(at);
    expect(returnAllowedAt("unsafe_location", at)).toEqual(at);
  });
});
