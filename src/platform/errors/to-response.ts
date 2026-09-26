import { z } from "zod";
import { AppError, isAppError, ValidationError } from "./app-error";

export type ErrorBody = {
  error: {
    code: string;
    message: string;
    request_id: string;
    details: { field?: string; issue: string }[];
  };
};

/** Convert a Zod failure into a validation AppError with field-level details. */
export function fromZodError(error: z.ZodError, code = "request.invalid"): AppError {
  return ValidationError(
    code,
    "Some of the information provided is invalid.",
    error.issues.map((issue) => {
      const field = issue.path.map(String).join(".");
      return field ? { field, issue: issue.message } : { issue: issue.message };
    }),
  );
}

/**
 * The single mapping from any thrown value to a safe client response.
 * Unknown errors become a generic 500: no stack, no SQL, no internals leak.
 */
export function toErrorResponse(error: unknown, requestId: string): { status: number; body: ErrorBody; headers: Record<string, string> } {
  const appError = isAppError(error)
    ? error
    : error instanceof z.ZodError
      ? fromZodError(error)
      : new AppError("internal", "internal_error", "Something went wrong on our side. Please try again.");

  const headers: Record<string, string> = { "x-request-id": requestId };
  if (appError.retryAfterSeconds !== undefined) headers["retry-after"] = String(appError.retryAfterSeconds);

  return {
    status: appError.httpStatus,
    headers,
    body: {
      error: {
        code: appError.code,
        message: appError.publicMessage,
        request_id: requestId,
        details: appError.details,
      },
    },
  };
}
