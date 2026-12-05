import { MAP_TILES } from "../maps/tiles";

/**
 * HTTP security headers (constitution section 43).
 *
 * The Content-Security-Policy uses a fresh nonce per request, so only scripts
 * that Next.js renders for this response can run: injected scripts are blocked
 * even if an XSS bug slips through.
 */
export function buildContentSecurityPolicy(options: { nonce: string; isDev: boolean; supabaseUrl?: string | undefined; livekitUrl?: string | undefined }): string {
  const connect = ["'self'"];
  const img = ["'self'", "blob:", "data:", MAP_TILES.origin];
  if (options.supabaseUrl) {
    const url = new URL(options.supabaseUrl);
    connect.push(url.origin, `wss://${url.host}`);
    img.push(url.origin); // product photos (public storage bucket)
  }
  if (options.livekitUrl) {
    const url = new URL(options.livekitUrl);
    if (url.protocol !== "wss:") throw new Error("LiveKit URL must use secure WebSockets.");
    connect.push(url.origin, `https://${url.host}`);
  }

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${options.nonce}'`, "'strict-dynamic'", ...(options.isDev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", `'nonce-${options.nonce}'`],
    "img-src": img,
    "font-src": ["'self'"],
    "connect-src": connect,
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    // Paystack's payment page, reached by redirect after confirming a delivery.
    "form-action": ["'self'", "https://checkout.paystack.com"],
    "frame-ancestors": ["'none'"],
  };

  const policy = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!options.isDev) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

/** Static headers applied to every response from next.config.ts. */
export const STATIC_SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Location is needed for map pins and rider tracking; camera for proof-of-delivery photos.
  { key: "Permissions-Policy", value: "geolocation=(self), camera=(self), microphone=(self), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
