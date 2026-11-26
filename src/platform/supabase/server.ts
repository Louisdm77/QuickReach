import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { coreEnv } from "../config/env";
import { authFetch } from "./auth-fetch";

/**
 * Supabase client bound to the current request's auth cookies.
 * Used for authentication only (sign-in, sessions, MFA). Business data goes
 * through domain services, never through this client.
 *
 * Cookies are httpOnly, Secure (outside local development) and SameSite=Lax.
 */
export async function supabaseServer() {
  const env = coreEnv();
  const cookieStore = await cookies();
  return createServerClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    // Time limit on every call to Supabase's login service (see auth-fetch.ts).
    global: { fetch: authFetch },
    cookieOptions: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    },
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          for (const { name, value, options } of toSet) cookieStore.set(name, value, options);
        } catch {
          // Server Components cannot set cookies; the proxy refreshes the
          // session on the next request, so this is safe to ignore here.
        }
      },
    },
  });
}

export type SupabaseServerClient = Awaited<ReturnType<typeof supabaseServer>>;
