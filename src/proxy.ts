import { type NextRequest, NextResponse } from "next/server";
import { isValidRequestId, requestId } from "@/platform/ids";
import { buildContentSecurityPolicy, newNonce } from "@/platform/security";

/**
 * Runs before every page request:
 *   * attaches a request id (accepted from upstream if well-formed) for log correlation;
 *   * sets a per-request CSP nonce.
 * Authentication and authorization are NOT decided here; every server action,
 * route handler and domain service checks them itself.
 */
export function proxy(request: NextRequest) {
  const incoming = request.headers.get("x-request-id");
  const id = incoming && isValidRequestId(incoming) ? incoming : requestId();
  const nonce = newNonce();
  const csp = buildContentSecurityPolicy({
    nonce,
    isDev: process.env.NODE_ENV === "development",
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", id);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("x-request-id", id);
  return response;
}

export const config = {
  matcher: [
    // Pages only: skip static assets, images and the favicon. Webhooks and the
    // public API set their own request ids in their handlers.
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
