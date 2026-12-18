"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

/**
 * Last-resort page when the app's main layout itself fails. It replaces the
 * whole document, so it can't use the app's components or styles. The error is
 * reported to monitoring; the reference matches the server logs.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "40px 16px", background: "#eefaf3", color: "#0f1a14" }}>
        <main style={{ maxWidth: 420, margin: "0 auto", display: "flex", flexDirection: "column", gap: 16 }}>
          <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong</h1>
          <p style={{ margin: 0, color: "#5b6b62" }}>Dehlivar couldn&apos;t load. Please try again in a moment.</p>
          {error.digest && (
            <p style={{ margin: 0, padding: 12, background: "#fff", borderRadius: 12, fontSize: 14 }}>
              Reference: <code style={{ fontWeight: 600 }}>{error.digest}</code>
              <br />
              If this keeps happening, send this reference to Dehlivar support.
            </p>
          )}
          <button
            type="button"
            onClick={reset}
            style={{ alignSelf: "flex-start", padding: "12px 20px", borderRadius: 999, border: 0, background: "#08875b", color: "#fff", fontWeight: 700, fontSize: 16 }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
