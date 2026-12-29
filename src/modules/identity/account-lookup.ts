import "server-only";
import { DbDeadlineError, type Sql, withDbDeadline } from "@/platform/db";
import { AppError } from "@/platform/errors";

/**
 * The account lookups every signed-in page starts with, under a time limit: a
 * database connection that stopped answering shows "try again" in seconds
 * instead of freezing the page until the platform's 300-second limit.
 */
export async function accountLookup<T>(what: string, run: (sql: Sql) => PromiseLike<T>): Promise<T> {
  return withDbDeadline(what, run).catch((e: unknown) => {
    throw e instanceof DbDeadlineError
      ? new AppError("integration", "db.unavailable", "We couldn't load your account just now. Please try again in a moment.", { cause: e })
      : e;
  });
}
