import type { MetadataRoute } from "next";

/**
 * The web app manifest: lets people add QuickReach to their home screen, and is
 * what the Android app (a Trusted Web Activity built with PWABuilder) is made
 * from. The Android app opens this site full screen; see docs/ANDROID.md.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/home",
    name: "QuickReach",
    short_name: "QuickReach",
    description: "Send a package, order from shops near you, or get riders for your business. See the price upfront and track it to the door.",
    lang: "en-NG",
    start_url: "/home",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#fbf8f1",
    theme_color: "#0f6b4a",
    categories: ["shopping", "food", "business", "travel"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
