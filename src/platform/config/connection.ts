// No "server-only" import: the request proxy uses this too. It holds no secrets.

/** Accepts the older NEXT_PUBLIC_-prefixed names too, so existing configs keep working. */
export function withLegacySupabaseNames(source: Record<string, string | undefined>): Record<string, string | undefined> {
  return {
    ...source,
    SUPABASE_URL: source.SUPABASE_URL || source.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_ANON_KEY: source.SUPABASE_ANON_KEY || source.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };
}

/**
 * Supabase URL and key without validation, for the request proxy, which must
 * keep serving pages (with auth refresh skipped) even if they are missing.
 */
export function supabaseConnection(source: Record<string, string | undefined> = process.env): { url?: string; anonKey?: string } {
  const merged = withLegacySupabaseNames(source);
  const out: { url?: string; anonKey?: string } = {};
  if (merged.SUPABASE_URL) out.url = merged.SUPABASE_URL;
  if (merged.SUPABASE_ANON_KEY) out.anonKey = merged.SUPABASE_ANON_KEY;
  return out;
}
