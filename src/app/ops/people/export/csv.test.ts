import { describe, expect, it } from "vitest";
import { peopleCsv } from "./csv";

describe("people spreadsheet", () => {
  it("quotes cells, formats phones and never lets a cell run as a formula", () => {
    const csv = peopleCsv([
      { id: "1", name: '=HYPERLINK("x")', email: "a@b.com", phone: "+2348031234567", role: "customer", detail: null, status: "active", joinedAt: new Date("2026-09-01T10:00:00Z"), address: 'Flat 2, "Blue" House', orders: 3, sends: 1, deliveries: 0 },
    ]);
    expect(csv.startsWith("﻿\"Name\"")).toBe(true);
    const row = csv.split("\r\n")[1]!;
    expect(row).toContain(`"'=HYPERLINK(""x"")"`);
    expect(row).toContain('"0803 123 4567"');
    expect(row).toContain('"Customer"');
    expect(row).toContain('"2026-09-01"');
    expect(row).toContain('"Flat 2, ""Blue"" House"');
  });
});
