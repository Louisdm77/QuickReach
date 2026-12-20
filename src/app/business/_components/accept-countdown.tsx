"use client";

import { useEffect, useState } from "react";

/** Last minutes, in which the countdown turns red. */
const URGENT_SECONDS = 3 * 60;

function remainingSeconds(deadline: number): number {
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
}

/**
 * Live countdown to a shop's accept-by time. Display only: the deadline itself
 * (and the automatic cancel and refund) is decided on the server. Until the
 * browser takes over, it shows the fixed clock time rendered by the server.
 */
export function AcceptCountdown({ acceptBy, fallback }: { acceptBy: string; fallback: string }) {
  const deadline = new Date(acceptBy).getTime();
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    const tick = () => setLeft(remainingSeconds(deadline));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [deadline]);

  if (left === null) {
    return (
      <p className="rounded-[var(--radius-md)] bg-warning/15 px-3 py-2 text-sm font-semibold">
        Accept or reject by {fallback}. After that it&apos;s cancelled and the customer is refunded automatically.
      </p>
    );
  }

  if (left === 0) {
    return (
      <p role="status" className="rounded-[var(--radius-md)] bg-danger/10 px-3 py-2 text-sm font-semibold text-danger">
        Time&apos;s up. This order is being cancelled and the customer refunded automatically.
      </p>
    );
  }

  const minutes = Math.floor(left / 60);
  const seconds = String(left % 60).padStart(2, "0");
  const urgent = left <= URGENT_SECONDS;
  return (
    <p className={`flex flex-wrap items-center gap-x-2 rounded-[var(--radius-md)] px-3 py-2 text-sm font-semibold ${urgent ? "bg-danger/10 text-danger" : "bg-warning/15"}`}>
      <span className="font-display text-xl font-extrabold tabular-nums" aria-hidden>
        {minutes}:{seconds}
      </span>
      <span className="sr-only">{minutes} minutes {seconds} seconds</span>
      <span>left to accept or reject. After that it&apos;s cancelled and the customer is refunded automatically.</span>
    </p>
  );
}
