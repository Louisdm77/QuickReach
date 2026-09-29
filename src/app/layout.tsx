import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { cookies, headers } from "next/headers";
import { THEME_COOKIE, themeFrom } from "./_lib/theme";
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

export const metadata: Metadata = {
  title: { default: "QuickReach", template: "%s · QuickReach" },
  description: "Commerce, fulfillment and delivery infrastructure for businesses.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbf8f1" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1512" },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Reading the request headers opts every page into dynamic rendering, which
  // the per-request CSP nonce (set in src/proxy.ts) requires.
  await headers();
  // Light, dark, or (no choice) follow the phone's setting.
  const theme = themeFrom((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <html lang="en" className={`${body.variable} ${display.variable} h-full antialiased`} {...(theme !== "auto" ? { "data-theme": theme } : {})}>
      <body className="min-h-full flex flex-col bg-surface text-fg">{children}</body>
    </html>
  );
}
