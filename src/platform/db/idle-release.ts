/**
 * Keeps a Vercel function awake until its idle database connections have closed.
 *
 * Vercel suspends a function as soon as its response is sent. The connection
 * pool closes idle connections with a timer (idle_timeout), but a suspended
 * function's timers don't run, so the connections stay open on the Supabase
 * pooler. After every deploy all old functions are suspended for good, and
 * their connections pile up until the pooler drops them: new requests then wait
 * for a free connection and the app appears to hang.
 *
 * This is Vercel's own fix (attachDatabasePool in @vercel/functions), which
 * doesn't support postgres.js: every use of the database restarts a wait of
 * idle_timeout plus a margin, handed to waitUntil so the function stays awake
 * until the pool has closed its idle connections. Idle waiting uses no CPU.
 */
export type IdleReleaseDeps = {
  waitUntil: (promise: Promise<unknown>) => void;
  /** When the platform will stop this invocation, if known. */
  deadline: () => Date | undefined;
  now: () => number;
};

export function idleRelease(waitMs: number, deps: IdleReleaseDeps): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finish: () => void = () => {};
  return function touched() {
    if (timer) clearTimeout(timer);
    finish();
    const promise = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const deadline = deps.deadline();
    const remaining = deadline ? deadline.getTime() - deps.now() - 1_000 : Number.POSITIVE_INFINITY;
    timer = setTimeout(() => {
      timer = undefined;
      finish();
    }, Math.max(100, Math.min(waitMs, remaining)));
    // Never keeps a local process (tests, scripts) running.
    timer.unref?.();
    deps.waitUntil(promise);
  };
}
