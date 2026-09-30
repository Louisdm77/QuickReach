"use client";

import "./globals.css";
import { type ErrorProps, ErrorView } from "./_components/error-view";

/** The last safety net: used only if the app frame itself fails to load. */
export default function GlobalError(props: ErrorProps) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-surface text-fg">
        <title>QuickReach</title>
        <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-4">
          <ErrorView {...props} />
        </main>
      </body>
    </html>
  );
}
