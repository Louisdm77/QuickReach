import { describe, expect, it } from "vitest";
import { chooseTab } from "./queue-tabs";

describe("chooseTab", () => {
  const order = ["pending", "reviewed"] as const;
  it("opens on the tab with the most in it", () => {
    expect(chooseTab(undefined, { pending: 0, reviewed: 7 }, order)).toBe("reviewed");
    expect(chooseTab(undefined, { pending: 3, reviewed: 1 }, order)).toBe("pending");
  });
  it("keeps the first tab on a tie", () => {
    expect(chooseTab(undefined, { pending: 0, reviewed: 0 }, order)).toBe("pending");
    expect(chooseTab(undefined, { pending: 2, reviewed: 2 }, order)).toBe("pending");
  });
  it("keeps the tab the person picked, and ignores unknown ones", () => {
    expect(chooseTab("pending", { pending: 0, reviewed: 7 }, order)).toBe("pending");
    expect(chooseTab("nonsense", { pending: 0, reviewed: 7 }, order)).toBe("reviewed");
  });
});
