"use client";

import { useFormStatus } from "react-dom";
import { Button } from "./button";
import { FormProblems } from "./form-problems";

/**
 * Submit button that disables itself while the form's server action runs
 * (prevents double submits), and points to anything that needs fixing when
 * the form comes back with problems.
 */
export function SubmitButton({ children, pendingLabel, variant = "primary" }: { children: React.ReactNode; pendingLabel: string; variant?: "primary" | "accent" | "secondary" | "danger" }) {
  const { pending } = useFormStatus();
  return (
    <>
      <Button type="submit" variant={variant} fullWidth disabled={pending} aria-disabled={pending}>
        {pending && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />}
        {pending ? pendingLabel : children}
      </Button>
      <FormProblems />
    </>
  );
}
