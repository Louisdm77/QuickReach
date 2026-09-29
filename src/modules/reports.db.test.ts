import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/modules/access";

/** The admin money report for a chosen range of days, and its PDF. Skipped without TEST_DATABASE_URL. */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("money report by dates (database)", () => {
  let payments: typeof import("@/modules/payments/server");
  const admin: Actor = { userId: "00000000-0000-4000-8000-0000000000e1", platformRoles: [{ role: "super_admin", cityIds: null }], memberships: [], driverId: null, customerId: null, mfaVerifiedAt: new Date() };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());

  beforeAll(async () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("SUPABASE_ANON_KEY", "local-test-anon-key-000000");
    vi.stubEnv("DATABASE_URL", url ?? "");
    payments = await import("@/modules/payments/server");
  });

  it("covers exactly the chosen days, and the range total adds up", async () => {
    const one = await payments.getMoneyReport(admin, { from: today, to: today });
    expect(one.days).toHaveLength(1);
    expect(one.from).toBe(today);
    expect(one.totals.range).toEqual(one.totals.today);
    const week = await payments.getMoneyReport(admin, { from: "2026-09-01", to: "2026-09-07" });
    expect(week.days.map((d) => d.day)).toEqual(["2026-09-07", "2026-09-06", "2026-09-05", "2026-09-04", "2026-09-03", "2026-09-02", "2026-09-01"]);
    const sum = week.days.reduce((a, d) => a + d.kept, 0n);
    expect(week.totals.range.kept).toBe(sum);
    await expect(payments.getMoneyReport(admin, { from: "2026-09-10", to: "2026-09-01" })).rejects.toThrow(/after the end date/);
    await expect(payments.getMoneyReport(admin, { from: "2024-01-01", to: "2026-09-01" })).rejects.toThrow(/one year/);
    await expect(payments.getMoneyReport(admin, { from: "yesterday", to: "today" })).rejects.toThrow(/dates again/);
    const owner: Actor = { ...admin, platformRoles: [] };
    await expect(payments.getMoneyReport(owner, { from: today, to: today })).rejects.toThrow();
  });

  it("makes a PDF with the company name", async () => {
    const { buildMoneyReportPdf, COMPANY_NAME } = await import("@/app/ops/money/report/pdf");
    const report = await payments.getMoneyReport(admin, { from: "2026-09-01", to: today });
    const pdf = await buildMoneyReportPdf(report);
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(pdf);
    expect(doc.getTitle()).toContain(COMPANY_NAME);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });
});
