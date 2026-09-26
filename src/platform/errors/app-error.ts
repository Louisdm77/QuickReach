/**
 * Typed application errors (constitution section 47).
 *
 * `code` is a stable, dotted, machine-readable identifier clients can branch on.
 * `publicMessage` is safe to show to end users. Anything else (causes, internal
 * context) is only ever logged, never returned.
 */
export type ErrorDetail = { field?: string; issue: string };

export type AppErrorKind =
  | "validation"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "invalid_transition"
  | "rate_limited"
  | "idempotency_mismatch"
  | "payment_provider"
  | "integration"
  | "internal";

const HTTP_STATUS: Record<AppErrorKind, number> = {
  validation: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  invalid_transition: 409,
  rate_limited: 429,
  idempotency_mismatch: 422,
  payment_provider: 502,
  integration: 502,
  internal: 500,
};

export type AppErrorOptions = {
  details?: ErrorDetail[];
  cause?: unknown;
  /** Non-sensitive context for logs only. Never serialized to clients. */
  context?: Record<string, unknown>;
  retryAfterSeconds?: number;
};

export class AppError extends Error {
  readonly kind: AppErrorKind;
  readonly code: string;
  readonly publicMessage: string;
  readonly details: ErrorDetail[];
  readonly context: Record<string, unknown>;
  readonly retryAfterSeconds: number | undefined;

  constructor(kind: AppErrorKind, code: string, publicMessage: string, options: AppErrorOptions = {}) {
    super(publicMessage, { cause: options.cause });
    this.name = "AppError";
    this.kind = kind;
    this.code = code;
    this.publicMessage = publicMessage;
    this.details = options.details ?? [];
    this.context = options.context ?? {};
    this.retryAfterSeconds = options.retryAfterSeconds;
  }

  get httpStatus(): number {
    return HTTP_STATUS[this.kind];
  }
}

export const ValidationError = (code: string, message: string, details: ErrorDetail[] = []) =>
  new AppError("validation", code, message, { details });

export const UnauthenticatedError = () =>
  new AppError("unauthenticated", "auth.required", "Please sign in to continue.");

export const ForbiddenError = (code = "auth.forbidden", context?: Record<string, unknown>) =>
  new AppError("forbidden", code, "You do not have permission to do that.", context ? { context } : {});

/**
 * Use for resources the caller may not see as well as ones that do not exist,
 * so ids cannot be probed (no difference between "not yours" and "missing").
 */
export const NotFoundError = (resource: string) =>
  new AppError("not_found", `${resource}.not_found`, "We couldn't find that.");

export const ConflictError = (code: string, message: string, context?: Record<string, unknown>) =>
  new AppError("conflict", code, message, context ? { context } : {});

export const InvalidTransitionError = (entity: string, from: string, event: string) =>
  new AppError("invalid_transition", `${entity}.invalid_transition`, `This ${entity} can't be updated that way right now.`, {
    context: { from, event },
  });

export const RateLimitedError = (retryAfterSeconds: number) =>
  new AppError("rate_limited", "rate_limited", "Too many attempts. Please wait and try again.", { retryAfterSeconds });

export const IdempotencyMismatchError = () =>
  new AppError(
    "idempotency_mismatch",
    "idempotency.key_reused",
    "This request key was already used for a different request.",
  );

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
