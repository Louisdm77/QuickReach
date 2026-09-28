import { type NextRequest, NextResponse } from "next/server";
import { safeNextPath } from "@/modules/identity";
import { logger } from "@/platform/logging";
import { supabaseServer } from "@/platform/supabase";

/**
 * Landing point for links in QuickReach emails (confirm address, reset password)
 * and for "Continue with Google / Apple".
 * Exchanges the one-time code for a session, then continues to a same-site page only.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = safeNextPath(url.searchParams.get("next"));
  // The person cancelled at Google/Apple, or the provider refused.
  if (url.searchParams.get("error")) return NextResponse.redirect(new URL("/sign-in?error=social_failed", url.origin));

  if (code && code.length <= 512) {
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, url.origin));
    logger.info({ module: "identity", operation: "auth_callback", code: error.code }, "auth link rejected");
  }
  return NextResponse.redirect(new URL("/sign-in?error=link_invalid", url.origin));
}
