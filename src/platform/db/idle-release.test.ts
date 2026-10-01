import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { idleRelease } from "./idle-release";

describe("idleRelease", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(deadline?: Date) {
    const waits: { promise: Promise<unknown>; done: boolean }[] = [];
    const touch = idleRelease(20_000, {
      waitUntil: (promise) => {
        const entry = { promise, done: false };
        void promise.then(() => (entry.done = true));
        waits.push(entry);
      },
      deadline: () => deadline,
      now: () => Date.now(),
    });
    return { touch, waits };
  }

  it("keeps the function awake until the wait has passed since the last use", async () => {
    const { touch, waits } = setup();
    touch();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(waits[0]!.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(waits[0]!.done).toBe(true);
  });

  it("restarts the wait on each use and lets the earlier one go", async () => {
    const { touch, waits } = setup();
    touch();
    await vi.advanceTimersByTimeAsync(15_000);
    touch();
    await vi.advanceTimersByTimeAsync(0);
    expect(waits[0]!.done).toBe(true);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(waits[1]!.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(waits[1]!.done).toBe(true);
  });

  it("never waits past the platform's deadline", async () => {
    const { touch, waits } = setup(new Date(Date.now() + 6_000));
    touch();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(waits[0]!.done).toBe(true);
  });
});
