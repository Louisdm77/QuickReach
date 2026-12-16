import { type NextRequest, NextResponse } from "next/server";
import { safeNextPath } from "@/modules/identity";
import { coreEnv } from "@/platform/config/env";
import { logger } from "@/platform/logging";
import { enabledOAuthProviders, isOAuthProvider, supabaseServer } from "@/platform/supabase";

/**
 * Starts "Continue with Google / Apple". A plain link (not a form) so the
 * browser simply navigates to the provider. Supabase keeps a one-time secret
 * in a cookie (PKCE) and /auth/callback finishes the sign-in.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/auth/oauth/[provider]">) {
  const { provider } = await params;
  const url = new URL(request.url);
  const failed = NextResponse.redirect(new URL("/sign-in?error=social_failed", url.origin));
  if (!isOAuthProvider(provider) || !(await enabledOAuthProviders()).includes(provider)) return failed;

  const next = safeNextPath(url.searchParams.get("next"));
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: `${coreEnv().APP_URL}/auth/callback?next=${encodeURIComponent(next)}`,
      skipBrowserRedirect: true,
      // Signing out of Dehlivar does not sign the browser out of Google.
      // Ask Google to show its account chooser so users can switch accounts.
      ...(provider === "google" ? { queryParams: { prompt: "select_account" } } : {}),
    },
  });
  if (error || !data.url) {
    logger.warn({ module: "identity", operation: "oauth_start", provider, code: error?.code }, "social sign-in could not start");
    return failed;
  }
  return NextResponse.redirect(data.url);
}
