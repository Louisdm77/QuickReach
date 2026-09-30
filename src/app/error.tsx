"use client";

import { ErrorView } from "./_components/error-view";

export default function ErrorPage(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-4">
      <ErrorView {...props} />
    </main>
  );
}
