"use client";

import { ErrorView } from "../../_components/error-view";

/** Errors in this area keep the header and tabs around them. */
export default function AreaError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorView {...props} />;
}
