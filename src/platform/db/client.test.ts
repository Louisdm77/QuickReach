import { describe, expect, it, vi } from "vitest";
import { toServerlessPoolerUrl } from "./client";

describe("Supabase pooler URL", () => {
  it("switches a session-mode pooler URL to transaction mode", () => {
    const r = toServerlessPoolerUrl("postgresql://postgres.abc:pa55word@aws-1-eu-west-1.pooler.supabase.com:5432/postgres");
    expect(r.switched).toBe(true);
    expect(r.url).toBe("postgresql://postgres.abc:pa55word@aws-1-eu-west-1.pooler.supabase.com:6543/postgres");
  });

  it("leaves transaction-mode and non-Supabase URLs alone", () => {
    const tx = "postgresql://postgres.abc:pw@aws-1-eu-west-1.pooler.supabase.com:6543/postgres";
    expect(toServerlessPoolerUrl(tx)).toEqual({ url: tx, switched: false });
    const local = "postgresql://postgres@localhost:54322/quickreach_test";
    expect(toServerlessPoolerUrl(local)).toEqual({ url: local, switched: false });
    expect(toServerlessPoolerUrl("not a url")).toEqual({ url: "not a url", switched: false });
  });
});


describe("fresh database connections after an idle pause", () => {
  it("reuses a pool only within the short freshness window", async () => {
    const { stillFresh, REUSE_WITHIN_MS } = await import("./client");
    expect(stillFresh(1_000, 1_000 + REUSE_WITHIN_MS)).toBe(true);
    expect(stillFresh(1_000, 1_000 + REUSE_WITHIN_MS + 1)).toBe(false);
    expect(stillFresh(0, 5)).toBe(false);
  });
});

describe("database time limit", () => {
  it("returns the answer when it comes in time", async () => {
    const { raceDeadline } = await import("./client");
    let timedOut = false;
    await expect(raceDeadline(Promise.resolve(42), 1_000, () => { timedOut = true; })).resolves.toBe(42);
    expect(timedOut).toBe(false);
  });

  it("gives up after the limit, runs the time-out step, and ignores a late failure", async () => {
    const { raceDeadline, DbDeadlineError } = await import("./client");
    let timedOut = false;
    const never = new Promise<number>((_r, reject) => setTimeout(() => reject(new Error("late")), 50));
    await expect(raceDeadline(never, 10, () => { timedOut = true; })).rejects.toBeInstanceOf(DbDeadlineError);
    expect(timedOut).toBe(true);
    await new Promise((r) => setTimeout(r, 60)); // the late rejection must not surface as unhandled
  });
});

describe("pool replacement never ends a pool another request may be using", () => {
  it("starts a fresh pool after a pause without ending the old one", async () => {
    vi.resetModules();
    const pools: { end: ReturnType<typeof vi.fn> }[] = [];
    vi.doMock("postgres", () => {
      const make = () => { const p = Object.assign(() => undefined, { end: vi.fn(async () => undefined) }); pools.push(p); return p; };
      return { default: Object.assign(make, { BigInt: {} }) };
    });
    vi.doMock("../config/env", () => ({ coreEnv: () => ({ DATABASE_URL: "postgresql://postgres@localhost:54322/x" }) }));
    vi.useFakeTimers();
    try {
      const { db, REUSE_WITHIN_MS } = await import("./client");
      const first = db();
      expect(db()).toBe(first); // reused within the window
      vi.advanceTimersByTime(REUSE_WITHIN_MS + 1);
      const second = db();
      expect(second).not.toBe(first);
      expect(pools[0]!.end).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.doUnmock("postgres");
      vi.doUnmock("../config/env");
      vi.resetModules();
    }
  });
});
