import "server-only";
import QRCode from "qrcode";

/** A QR code for a link, as an SVG data URL (shown with <img>, so no inline markup is needed). */
export async function qrDataUrl(text: string): Promise<string> {
  const svg = await QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: "#14201a", light: "#ffffff" } });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/** The same QR code as a PNG image (for PDFs and printing). */
export async function qrPng(text: string, width = 900): Promise<Buffer> {
  return QRCode.toBuffer(text, { type: "png", errorCorrectionLevel: "M", margin: 1, width, color: { dark: "#14201a", light: "#ffffff" } });
}
