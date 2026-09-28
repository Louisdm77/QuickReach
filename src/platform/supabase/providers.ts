import "server-only";
import { coreEnv } from "../config/env";
import { logger } from "../logging";

/** Social sign-in providers QuickReach supports. */
export const OAUTH_PROVIDERS = ["google", "apple"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export const isOAuthProvider = (value: string): value is OAuthProvider => (OAUTH_PROVIDERS as readonly string[]).includes(value);

/**
 * Which social sign-ins are switched on in Supabase right now. Read from
 * Supabase's public settings (cached for 5 minutes), so a button appears as
 * soon as the provider is set up there and never shows while it would fail.
 */
export async function enabledOAuthProviders(): Promise<OAuthProvider[]> {
  const env = coreEnv();
  try {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: env.SUPABASE_ANON_KEY },
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`settings responded ${res.status}`);
    const body = (await res.json()) as { external?: Record<string, unknown> };
    return OAUTH_PROVIDERS.filter((p) => body.external?.[p] === true);
  } catch (error) {
    logger.warn({ module: "identity", operation: "oauth_settings", err: error }, "could not read sign-in providers");
    return [];
  }
}
