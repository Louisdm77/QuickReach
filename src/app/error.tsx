"use client";

import Link from "next/link";
import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { Button, buttonClasses } from "@/ui";

/**
 * Shown when a page fails on the server. No technical details are displayed;
 * the reference code matches the "digest" in the server logs, so a screenshot
 * of this page is enough to find the cause.
 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-10">
      <h1 className="text-2xl font-bold">Something went wrong</h1>
      <p className="text-fg-muted">This page couldn&apos;t load. Please try again in a moment.</p>
      {error.digest && (
        <p className="rounded-[var(--radius-md)] bg-surface p-3 text-sm">
          Reference: <code className="font-mono font-semibold">{error.digest}</code>
          <br />
          <span className="text-fg-muted">If this keeps happening, send this reference to Deliverr support.</span>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={reset}>Try again</Button>
        <Link href="/account" className={buttonClasses("secondary")}>
          Go to your account
        </Link>
      </div>
    </main>
  );
}
