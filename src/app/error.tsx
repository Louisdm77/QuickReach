"use client";

import { type ErrorProps, ErrorView } from "./_components/error-view";

export default function ErrorPage(props: ErrorProps) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-4">
      <ErrorView {...props} />
    </main>
  );
}
