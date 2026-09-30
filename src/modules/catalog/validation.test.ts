import { describe, expect, it } from "vitest";
import { parseOptionLines, productSchema } from "./validation";

describe("product options box", () => {
  it("reads one option per line, with naira prices", () => {
    expect(parseOptionLines("Large, 3500\n\n  Family pack: ₦7,000 \nSmall 1500.50")).toEqual({
      options: [
        { name: "Large", price: "3500" },
        { name: "Family pack", price: "7000" },
        { name: "Small", price: "1500.50" },
      ],
    });
    expect(parseOptionLines("")).toEqual({ options: [] });
  });

  it("explains what's wrong", () => {
    expect(parseOptionLines("Large")).toHaveProperty("error");
    expect(parseOptionLines("Large, lots")).toHaveProperty("error");
    expect(parseOptionLines("Large, 3500\nlarge, 4000")).toMatchObject({ error: expect.stringMatching(/twice/) });
    expect(parseOptionLines("Regular, 2000")).toMatchObject({ error: expect.stringMatching(/main price/) });
    expect(parseOptionLines(Array.from({ length: 11 }, (_, i) => `Size ${i}, 100`).join("\n"))).toMatchObject({ error: expect.stringMatching(/up to 10/) });
  });

  it("is part of the product form", () => {
    const base = { name: "Jollof rice", description: "", price: "2000", sizeClass: "small", active: true };
    expect(productSchema.parse({ ...base, options: "Large, 3500" }).options).toEqual([{ name: "Large", price: "3500" }]);
    expect(productSchema.parse(base).options).toEqual([]);
    expect(productSchema.safeParse({ ...base, options: "Large" }).success).toBe(false);
  });
});
