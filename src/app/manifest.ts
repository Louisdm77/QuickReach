import type { MetadataRoute } from "next";

/** Lets people add QuickReach to their phone's home screen with its own icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "QuickReach",
    short_name: "QuickReach",
    description: "Deliveries for your business, done.",
    start_url: "/home",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0f6b4a",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
