import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { supabaseConnection } from "@/platform/config/connection";
import { isValidRequestId, requestId } from "@/platform/ids";
import { authFetch, withinDeadline } from "@/platform/supabase/auth-fetch";
import { buildContentSecurityPolicy, newNonce } from "@/platform/security";

/**
 * Runs before every page request:
 *   * attaches a request id (accepted from upstream if well-formed) for log correlation;
 *   * sets a per-request CSP nonce;
 *   * refreshes the Supabase auth session cookie when it is close to expiry.
 *
 * It does NOT decide who may see what. Every page, server action and domain
 * service checks authentication and authorization itself.
 */
export async function proxy(request: NextRequest) {
  const incoming = request.headers.get("x-request-id");
  const id = incoming && isValidRequestId(incoming) ? incoming : requestId();
  const nonce = newNonce();
  const { url, anonKey: key } = supabaseConnection();
  const csp = buildContentSecurityPolicy({
    nonce,
    isDev: process.env.NODE_ENV === "development",
    supabaseUrl: url,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", id);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  let refreshedCookies: { name: string; value: string; options: Record<string, unknown> }[] = [];
  if (url && key) {
    const supabase = createServerClient(url, key, {
      // Time limit on calls to Supabase's login service, so a stall can't freeze every page.
      global: { fetch: authFetch },
      // Same options as src/platform/supabase/server.ts: auth cookies are never readable by page scripts.
      cookieOptions: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet) => {
          for (const { name, value } of toSet) request.cookies.set(name, value);
          // Pages rendered for THIS request must see the refreshed session too.
          requestHeaders.set("cookie", request.cookies.toString());
          refreshedCookies = toSet;
        },
      },
    });
    // Validates the session and refreshes it if needed. Result intentionally unused;
    // if the login service is slow or down the page still loads and checks again itself.
    await withinDeadline(supabase.auth.getClaims(), 3_000, "proxy session refresh").catch(() => undefined);
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  for (const { name, value, options } of refreshedCookies) response.cookies.set(name, value, options);
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("x-request-id", id);
  return response;
}

export const config = {
  matcher: [
    // Pages only: skip static assets, images, the favicon and /.well-known (the Android app link file). Webhooks and the
    // public API set their own request ids in their handlers.
    {
      source: "/((?!api|\\.well-known|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
