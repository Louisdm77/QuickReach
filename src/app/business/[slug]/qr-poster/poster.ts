import "server-only";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { qrPng } from "@/platform/qr";

/**
 * A one-page A4 poster for a shop's counter or door: the shop's name, a big
 * QR code to its page on QuickReach, and the link written out for people who
 * can't scan.
 */
const W = 595;
const H = 842;
const GREEN = rgb(15 / 255, 107 / 255, 74 / 255);
const YELLOW = rgb(1, 201 / 255, 64 / 255);
const INK = rgb(20 / 255, 32 / 255, 26 / 255);
const MUTED = rgb(86 / 255, 99 / 255, 91 / 255);
const WHITE = rgb(1, 1, 1);

export async function buildShopPoster(input: { shopName: string; url: string }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${input.shopName} on QuickReach`);
  doc.setCreator("QuickReach");
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([W, H]);
  // Standard PDF fonts only have Latin letters: anything else is dropped rather than failing.
  const safe = (t: string) => t.replace(/[^\x20-\x7E -ÿ]/g, "").trim();
  const centred = (text: string, y: number, size: number, font = bold, color = INK) => {
    const t = safe(text);
    page.drawText(t, { x: (W - font.widthOfTextAtSize(t, size)) / 2, y, size, font, color });
  };
  const fit = (text: string, max: number, start: number) => {
    let size = start;
    while (size > 18 && bold.widthOfTextAtSize(safe(text), size) > max) size -= 2;
    return size;
  };

  page.drawRectangle({ x: 0, y: H - 190, width: W, height: 190, color: GREEN });
  centred("Order from", H - 80, 22, regular, WHITE);
  const nameSize = fit(input.shopName, W - 80, 44);
  centred(input.shopName, H - 135, nameSize, bold, WHITE);
  page.drawRectangle({ x: W / 2 - 70, y: H - 172, width: 140, height: 6, color: YELLOW });

  const png = await doc.embedPng(await qrPng(input.url, 900));
  const size = 360;
  page.drawRectangle({ x: (W - size) / 2 - 14, y: 300 - 14, width: size + 28, height: size + 28, color: WHITE, borderColor: INK, borderWidth: 3 });
  page.drawImage(png, { x: (W - size) / 2, y: 300, width: size, height: size });

  centred("Scan with your phone camera", 250, 24);
  centred("to see what we sell and order for delivery", 222, 16, regular, MUTED);
  centred(input.url.replace(/^https?:\/\//, ""), 180, 14, bold, GREEN);

  page.drawRectangle({ x: 0, y: 0, width: W, height: 90, color: YELLOW });
  centred("Delivered by QuickReach", 38, 20, bold, INK);
  return doc.save();
}
