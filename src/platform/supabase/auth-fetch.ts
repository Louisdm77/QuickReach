// No "server-only" import: the request proxy uses this too. It holds no secrets.

/**
 * fetch for Supabase's login service, with a time limit.
 *
 * Every signed-in page checks the session with Supabase (in the proxy and on
 * the page). Without a limit, one stall in that service made every signed-in
 * page hang until Vercel stopped it (the freezes of 25 and 26 Nov 2026: pages
 * timed out while the database sat idle). With it, a slow moment fails fast
 * and the next try works. Slow or failed checks are logged so they can be seen.
 *
 * The Supabase library also retries a failed session refresh for up to about
 * 30 seconds, so callers put an overall deadline on the whole check as well
 * (withinDeadline below).
 */
export const AUTH_TIMEOUT_MS = 5_000;
const SLOW_MS = 2_000;

function describe(input: RequestInfo | URL): string {
  try {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return url.pathname; // never the query string (it can hold tokens)
  } catch {
    return "unknown";
  }
}

function log(level: "warn" | "error", msg: string, fields: Record<string, unknown>): void {
  // Same JSON shape as the app logger; plain console so the proxy can use it too.
  const line = JSON.stringify({ level, time: new Date().toISOString(), service: "quickreach", module: "auth", msg, ...fields });
  if (level === "error") console.error(line);
  else console.warn(line);
}

export function makeAuthFetch(timeoutMs: number = AUTH_TIMEOUT_MS, base: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const started = Date.now();
    const limit = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, limit]) : limit;
    try {
      const res = await base(input, { ...init, signal });
      const ms = Date.now() - started;
      if (ms > SLOW_MS) log("warn", "slow answer from the Supabase login service", { path: describe(input), ms, status: res.status });
      return res;
    } catch (error) {
      const ms = Date.now() - started;
      const timedOut = limit.aborted;
      log("error", timedOut ? "the Supabase login service didn't answer in time" : "couldn't reach the Supabase login service", {
        path: describe(input),
        ms,
        reason: error instanceof Error ? error.name : "unknown",
      });
      throw error;
    }
  };
}

export const authFetch = makeAuthFetch();

export class AuthDeadlineError extends Error {
  override name = "AuthDeadlineError";
}

/**
 * Waits for a session check at most `ms`. Past that, the page carries on (the
 * check may still finish in the background) and the caller decides what to do.
 */
export async function withinDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      log("error", "gave up waiting for the Supabase login service", { what, ms });
      reject(new AuthDeadlineError(`${what} took longer than ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
    work.catch(() => undefined); // a late failure must not crash the server
  }
}
