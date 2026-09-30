"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, buttonClasses } from "@/ui";

/**
 * Shown when a page fails on the server. "Try again" asks the server for the
 * page again (a plain retry would only redraw the same error). No technical
 * details are shown; the reference matches the server logs.
 */
export function ErrorView({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [tries, setTries] = useState(0);
  const retry = () =>
    startTransition(() => {
      setTries((n) => n + 1);
      router.refresh();
      reset();
    });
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
        <Button onClick={retry} disabled={pending}>
          {pending ? "Trying again..." : "Try again"}
        </Button>
        <Link href="/account" className={buttonClasses("secondary")}>
          Go to your account
        </Link>
      </div>
    </div>
  );
}
