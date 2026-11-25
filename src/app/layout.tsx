import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import "./globals.css";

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
 * Longest a page or action may run on Vercel (seconds). If the database ever
 * stops answering, a request fails after this instead of hanging for 5
 * minutes, and Vercel replaces the stuck server with a fresh one sooner.
 * Leaves room for the background tidy-up (Paystack checks, at most 25 s).
 */
export const maxDuration = 60;

export const metadata: Metadata = {
  title: { default: "Deliverr", template: "%s · Deliverr" },
  description: "Commerce, fulfillment and delivery infrastructure for businesses.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#fbf8f1",
  colorScheme: "light",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Reading the request headers opts every page into dynamic rendering, which
  // the per-request CSP nonce (set in src/proxy.ts) requires.
  await headers();

  return (
    <html lang="en" className={`${body.variable} ${display.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-surface text-fg">{children}</body>
    </html>
  );
}
