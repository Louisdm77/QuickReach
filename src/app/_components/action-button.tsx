"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { Alert, Button } from "@/ui";
import type { FormState } from "../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;
type Variant = "primary" | "accent" | "secondary" | "danger";

/** One button that runs a server action, with hidden values and an inline error. */
export function ActionButton({
  action,
  hidden,
  label,
  pendingLabel,
  variant = "primary",
  fullWidth = true,
}: {
  action: Action;
  hidden: Record<string, string>;
  label: string;
  pendingLabel: string;
  variant?: Variant;
  fullWidth?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const router = useRouter();
  useEffect(() => { if (state.ok) router.refresh(); }, [state, router]);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <Button type="submit" variant={variant} fullWidth={fullWidth} disabled={pending} aria-disabled={pending}>
        {pending && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />}
        {pending ? pendingLabel : label}
      </Button>
    </form>
  );
}

/** Reloads the page's data every few seconds while the tab is visible (new jobs, cancellations). */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    // Coming back to the tab or app: update at once instead of waiting.
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router, seconds]);
  return null;
}

/** Counts down the seconds to a moment (a job offer running out), then reloads the page's data. */
export function SecondsLeft({ until }: { until: Date }) {
  const router = useRouter();
  const end = new Date(until).getTime();
  // Worked out in the browser only: the server's clock and the phone's would disagree while the page loads.
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [end]);
  useEffect(() => {
    if (left === 0) router.refresh();
  }, [left, router]);
  if (left === null) return <span aria-hidden>…</span>;
  return <span className="tabular-nums">{left >= 90 ? `${Math.ceil(left / 60)} min` : `${left}s`}</span>;
}
