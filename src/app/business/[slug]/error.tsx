"use client";

import { type ErrorProps, ErrorView } from "../../_components/error-view";

/** Errors in this area keep the header and tabs around them. */
export default function AreaError(props: ErrorProps) {
  return <ErrorView {...props} />;
}
