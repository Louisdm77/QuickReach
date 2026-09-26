"use client";

import { useFormStatus } from "react-dom";
import { Button } from "./button";

/** Submit button that disables itself while the form's server action runs (prevents double submits). */
export function SubmitButton({ children, pendingLabel }: { children: React.ReactNode; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" fullWidth disabled={pending} aria-disabled={pending}>
      {pending ? pendingLabel : children}
    </Button>
  );
}
