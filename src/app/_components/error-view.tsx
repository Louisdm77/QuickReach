"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button, buttonClasses } from "@/ui";

export type ErrorProps = { error: Error & { digest?: string }; reset: () => void; retry?: () => void };

const RELOAD_KEY = "qr.errorReloadAt";

/**
 * Tells the server what went wrong on the phone, so it can be looked into
 * (errors from the server already have a reference in the server logs).
 */
function report(error: Error & { digest?: string }) {
  try {
    const body = JSON.stringify({
      message: String(error.message ?? "").slice(0, 300),
      name: String(error.name ?? "").slice(0, 60),
      digest: error.digest ?? null,
      path: window.location.pathname,
    });
    if (!navigator.sendBeacon?.("/api/client-error", new Blob([body], { type: "application/json" }))) {
      void fetch("/api/client-error", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
    }
  } catch {
    // Reporting must never cause another error.
  }
}

/** A full reload is tried at most once a minute (so a real fault can't loop). */
function mayReload(): boolean {
  try {
    return Date.now() - Number(window.sessionStorage.getItem(RELOAD_KEY) ?? 0) > 60_000;
  } catch {
    return false;
  }
}

function reload() {
  try {
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // Reload anyway.
  }
  window.location.reload();
}

/**
 * Shown when a page fails. Errors from the server have a reference ("digest")
 * that matches the server logs; "Try again" asks the server for the page again.
 * Errors without one happened in the phone's browser, most often because the
 * app was updated while the page was open: then the page reloads itself once
 * to pick up the new version, and "Try again" does a full reload.
 */
export function ErrorView({ error, reset, retry }: ErrorProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [tries, setTries] = useState(0);
  const inBrowser = !error.digest;
  // Browser-side errors only ever render in the browser, so reading storage here is safe.
  const [reloading, setReloading] = useState(() => inBrowser && typeof window !== "undefined" && mayReload());

  useEffect(() => report(error), [error]);
  useEffect(() => {
    if (reloading) reload();
  }, [reloading]);

  const tryAgain = () => {
    setTries((n) => n + 1);
    if (inBrowser) {
      setReloading(true);
      return;
    }
    startTransition(() => {
      if (retry) retry();
      else {
        router.refresh();
        reset();
      }
    });
  };

  if (reloading) {
    return (
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 py-10">
        <p className="text-fg-muted" role="status">
          Loading the latest version...
        </p>
      </div>
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 py-10">
      <h1 className="text-2xl font-bold">Something went wrong</h1>
      <p className="text-fg-muted">
        {tries > 0 ? "It still didn't load. Please check your internet, or try again in a few minutes." : "This page couldn't load. Please try again."}
      </p>
      {error.digest && (
        <p className="rounded-[var(--radius-md)] bg-bg p-3 text-sm">
          Reference: <code className="font-mono font-semibold">{error.digest}</code>
          <br />
          <span className="text-fg-muted">If this keeps happening, send this reference to QuickReach support.</span>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={tryAgain} disabled={pending}>
          {pending ? "Trying again..." : "Try again"}
        </Button>
        <Link href="/account" className={buttonClasses("secondary")}>
          Go to your account
        </Link>
      </div>
    </div>
  );
}
