import "server-only";
import { z } from "zod";
import { isAppError } from "@/platform/errors";
import { logger } from "@/platform/logging";

/** The state every form's server action returns to its page. */
export type FormState = {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string>;
};

export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join(".") || "_form";
    out[key] ??= issue.message;
  }
  return out;
}

/**
 * Turn anything a service throws into a safe form message. Known application
 * errors show their public message; anything else is logged and shown generically.
 */
export function errorToFormState(error: unknown, context: { operation: string; values?: Record<string, string> }): FormState {
  const values = context.values ? { values: context.values } : {};
  if (isAppError(error)) {
    const fieldErrors: Record<string, string> = {};
    for (const d of error.details) if (d.field) fieldErrors[d.field] = d.issue;
    return { error: error.publicMessage, ...(Object.keys(fieldErrors).length ? { fieldErrors } : {}), ...values };
  }
  if (error instanceof z.ZodError) return { fieldErrors: zodFieldErrors(error), ...values };
  logger.error({ err: error, operation: context.operation }, "unexpected error in form action");
  return { error: "Something went wrong on our side. Please try again.", ...values };
}

export function formText(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
}

export const formChecked = (form: FormData, key: string): boolean => form.get(key) === "on";

/** Text fields to send back so the form keeps what the person typed. */
export function formValues(form: FormData, keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(keys.map((k) => [k, formText(form, k)]));
}
