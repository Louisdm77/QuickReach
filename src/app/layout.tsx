import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import "./globals.css";
import { AnnouncementBanner } from "./_components/announcement-banner";
import { DeliveryVoiceCallProvider } from "./_components/delivery-voice-call-provider";

// Self-hosted (SIL Open Font License) so builds never depend on a third-party font CDN.
const body = localFont({
  src: "../../node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
  variable: "--font-body",
  weight: "100 1000",
  display: "swap",
});
const display = localFont({
  src: "../../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2",
  variable: "--font-display-face",
  weight: "200 800",
  display: "swap",
});

/**
 * Pages and their server actions stop after 60 s instead of the platform's
 * 300 s, so a stuck request fails fast and can be retried. Normal pages finish
 * in well under a second. API routes (webhooks, scheduled jobs) keep their own.
 */
export const maxDuration = 60;

export const metadata: Metadata = {
  title: { default: "Doorly", template: "%s · Doorly" },
  description: "Commerce, fulfillment and delivery infrastructure for businesses.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#00875a",
  colorScheme: "light",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Reading the request headers opts every page into dynamic rendering, which
  // the per-request CSP nonce (set in src/proxy.ts) requires.
  await headers();

  return (
    <html lang="en" className={`${body.variable} ${display.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-surface text-fg"><AnnouncementBanner /><DeliveryVoiceCallProvider>{children}</DeliveryVoiceCallProvider></body>
    </html>
  );
}
