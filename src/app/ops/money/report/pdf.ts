import "server-only";
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";
import type { DayFigures, MoneyReport } from "@/modules/payments/server";
import { format, fromDto, money, type MoneyDto } from "@/platform/money";

/**
 * The admin money report as a PDF (A4, landscape): the company name at the
 * top, the dates covered, the totals, every day, and the payments and refunds
 * in that time. Built with the standard PDF fonts, which have no naira sign,
 * so amounts are written "NGN 1,234.00".
 */
export const COMPANY_NAME = "Deliverr";

const W = 842;
const H = 595;
const M = 36; // page margin
const GREEN = rgb(15 / 255, 107 / 255, 74 / 255);
const YELLOW = rgb(1, 201 / 255, 64 / 255);
const INK = rgb(20 / 255, 32 / 255, 26 / 255);
const MUTED = rgb(86 / 255, 99 / 255, 91 / 255);
const LINE = rgb(235 / 255, 228 / 255, 214 / 255);
const CREAM = rgb(251 / 255, 248 / 255, 241 / 255);

const longDay = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const plainDay = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const stamp = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

export async function buildMoneyReportPdf(report: MoneyReport, generatedAt = new Date()): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${COMPANY_NAME} money report ${report.from} to ${report.to}`);
  doc.setAuthor(COMPANY_NAME);
  doc.setCreator(COMPANY_NAME);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const c = report.currency;
  const naira = (v: bigint) => format(money(v, c), "en-NG").replace("₦", "NGN ");
  const dto = (d: MoneyDto) => naira(fromDto(d).amountMinor);
  const period = report.from === report.to ? plainDay.format(day(report.from)) : `${plainDay.format(day(report.from))} to ${plainDay.format(day(report.to))}`;

  let page!: PDFPage;
  let y = 0;
  const pages: PDFPage[] = [];

  const text = (t: string, x: number, yy: number, size = 9, font: PDFFont = regular, color = INK) => page.drawText(t, { x, y: yy, size, font, color });
  const right = (t: string, xRight: number, yy: number, size = 9, font: PDFFont = regular, color = INK) =>
    page.drawText(t, { x: xRight - font.widthOfTextAtSize(t, size), y: yy, size, font, color });

  function newPage(first: boolean) {
    page = doc.addPage([W, H]);
    pages.push(page);
    page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(1, 1, 1) });
    if (first) {
      page.drawRectangle({ x: 0, y: H - 92, width: W, height: 92, color: GREEN });
      page.drawRectangle({ x: M, y: H - 58, width: 22, height: 22, color: YELLOW });
      text(COMPANY_NAME, M + 32, H - 54, 24, bold, rgb(1, 1, 1));
      text("Money report", M + 32, H - 76, 12, regular, rgb(1, 1, 1));
      right(period, W - M, H - 50, 13, bold, rgb(1, 1, 1));
      right(`Made ${stamp.format(generatedAt)} (Lagos time)`, W - M, H - 70, 9, regular, rgb(1, 1, 1));
      y = H - 120;
    } else {
      text(`${COMPANY_NAME} · Money report · ${period}`, M, H - 30, 9, bold, GREEN);
      page.drawLine({ start: { x: M, y: H - 38 }, end: { x: W - M, y: H - 38 }, thickness: 1, color: LINE });
      y = H - 60;
    }
  }
  const need = (h: number, onNewPage?: () => void) => {
    if (y - h < M + 20) {
      newPage(false);
      onNewPage?.();
    }
  };

  newPage(true);

  // ---- Totals for the whole period
  const t = report.totals.range;
  text("Totals for this period", M, y, 13, bold);
  y -= 12;
  const tiles: [string, string][] = [
    ["Kept by Deliverr", naira(t.kept)],
    ["Delivery fees earned", naira(t.fees)],
    ["Rider pay", naira(t.riderPay)],
    ["Items sold by shops", naira(t.itemSales)],
    ["Commission on shop sales", naira(t.commission)],
    ["Paid online", naira(t.collectedOnline)],
    ["Paystack fees", naira(t.paymentFees)],
    ["Refunded", naira(t.refunds)],
    ["Paid to riders", naira(t.paidToRiders)],
    ["Paid to businesses", naira(t.paidToBusinesses)],
    ["Deliveries", `${t.delivered} delivered of ${t.requested} requested`],
  ];
  const cols = 5;
  const tw = (W - 2 * M - (cols - 1) * 8) / cols;
  tiles.forEach(([label, value], i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = M + col * (tw + 8);
    const top = y - row * 50;
    page.drawRectangle({ x, y: top - 44, width: tw, height: 44, color: i === 0 ? rgb(227 / 255, 241 / 255, 234 / 255) : CREAM, borderColor: LINE, borderWidth: 0.8 });
    text(label, x + 8, top - 15, 8, regular, MUTED);
    text(value, x + 8, top - 32, i === 9 ? 9 : 11, bold);
  });
  y -= 2 * 50 + 10;

  text(
    `Right now (${stamp.format(generatedAt)}): owed to riders ${dto(report.owedToRiders)} · owed to businesses ${dto(report.owedToBusinesses)} · held for orders on the way ${dto(report.heldForOrders)} · refunds not finished ${dto(report.refundsPending)}`,
    M,
    y,
    8.5,
    regular,
    MUTED,
  );
  y -= 26;

  // ---- Day by day
  const columns: { label: string; w: number; get: (d: DayFigures) => string }[] = [
    { label: "Day", w: 92, get: (d) => longDay.format(day(d.day)) },
    { label: "Requested", w: 52, get: (d) => String(d.requested) },
    { label: "Delivered", w: 50, get: (d) => String(d.delivered) },
    { label: "Fees earned", w: 70, get: (d) => naira(d.fees) },
    { label: "Rider pay", w: 66, get: (d) => naira(d.riderPay) },
    { label: "Kept", w: 66, get: (d) => naira(d.kept) },
    { label: "Items sold", w: 66, get: (d) => naira(d.itemSales) },
    { label: "Paid online", w: 70, get: (d) => naira(d.collectedOnline) },
    { label: "Paystack fees", w: 62, get: (d) => naira(d.paymentFees) },
    { label: "Refunded", w: 62, get: (d) => naira(d.refunds) },
    { label: "Riders paid", w: 62, get: (d) => naira(d.paidToRiders) },
    { label: "Shops paid", w: 62, get: (d) => naira(d.paidToBusinesses) },
  ];
  const tableW = columns.reduce((a, col) => a + col.w, 0);
  const scale = (W - 2 * M) / tableW;
  const header = () => {
    page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 18, color: GREEN });
    let x = M;
    columns.forEach((col, i) => {
      const w = col.w * scale;
      if (i === 0) text(col.label, x + 4, y, 7.5, bold, rgb(1, 1, 1));
      else right(col.label, x + w - 4, y, 7.5, bold, rgb(1, 1, 1));
      x += w;
    });
    y -= 18;
  };
  need(60);
  text("Day by day", M, y, 13, bold);
  y -= 22;
  header();
  const daysAsc = [...report.days].reverse();
  daysAsc.forEach((d, n) => {
    need(16, header);
    if (n % 2 === 1) page.drawRectangle({ x: M, y: y - 5, width: W - 2 * M, height: 15, color: CREAM });
    let x = M;
    columns.forEach((col, i) => {
      const w = col.w * scale;
      const v = col.get(d);
      const zero = v === "0" || v === naira(0n);
      if (i === 0) text(v, x + 4, y, 7.5, regular);
      else right(v, x + w - 4, y, 7.5, i === 5 ? bold : regular, zero ? MUTED : INK);
      x += w;
    });
    y -= 15;
  });
  // Total row
  need(18);
  page.drawLine({ start: { x: M, y: y + 9 }, end: { x: W - M, y: y + 9 }, thickness: 1, color: INK });
  {
    let x = M;
    const totalRow: DayFigures = { day: "", ...t };
    columns.forEach((col, i) => {
      const w = col.w * scale;
      if (i === 0) text("Total", x + 4, y - 2, 8, bold);
      else right(col.get(totalRow), x + w - 4, y - 2, 7.5, bold);
      x += w;
    });
    y -= 30;
  }

  // ---- Payments out and refunds
  const list = (title: string, empty: string, rows: [string, string, string][]) => {
    need(50);
    text(title, M, y, 13, bold);
    y -= 18;
    if (rows.length === 0) {
      text(empty, M, y, 9, regular, MUTED);
      y -= 24;
      return;
    }
    rows.forEach(([when, what, amount], n) => {
      need(15);
      if (n % 2 === 1) page.drawRectangle({ x: M, y: y - 5, width: W - 2 * M, height: 15, color: CREAM });
      text(when, M + 4, y, 8, regular, MUTED);
      text(what.length > 110 ? `${what.slice(0, 107)}...` : what, M + 130, y, 8);
      right(amount, W - M - 4, y, 8, bold);
      y -= 15;
    });
    y -= 16;
  };
  list(
    "Payments to riders and businesses",
    "None in this period.",
    report.payouts.map((p) => [stamp.format(p.at), `${p.to} (${p.kind})${p.note ? ` · ${p.note}` : ""}`, dto(p.amount)]),
  );
  const REFUND: Record<string, string> = { requested: "asked Paystack", processing: "being sent", succeeded: "refunded", failed: "failed" };
  list(
    "Refunds",
    "None in this period.",
    report.refunds.map((r) => [stamp.format(r.at), `${r.business} · ${r.reference} · ${REFUND[r.status] ?? r.status}`, dto(r.amount)]),
  );

  // ---- Page numbers
  pages.forEach((p, i) => {
    const label = `${COMPANY_NAME} · page ${i + 1} of ${pages.length}`;
    p.drawText(label, { x: W - M - regular.widthOfTextAtSize(label, 8), y: 18, size: 8, font: regular, color: MUTED });
  });
  return doc.save();
}
