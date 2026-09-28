import "server-only";
import type { Sql, Tx } from "@/platform/db";
import { AppError } from "@/platform/errors";

/**
 * One role per account: QuickReach staff, a business, a rider, or a customer who shops. The
 * database enforces it too (identity.enforce_one_role); this gives people a
 * clear message before they fill in a form.
 */
export type AccountRole = "staff" | "business" | "rider" | "customer";

export async function getAccountRole(sql: Sql | Tx, userId: string): Promise<AccountRole | null> {
  const [row] = await sql<{ role: AccountRole | null }[]>`select identity.account_role(${userId}) as role`;
  return row?.role ?? null;
}

const WHAT: Record<AccountRole, string> = {
  staff: "a QuickReach admin account",
  business: "a business account",
  rider: "a rider account",
  customer: "a shopping account",
};

/** Throws a friendly error if the account already has a different role. */
export async function assertCanBecome(sql: Sql | Tx, userId: string, wanted: AccountRole): Promise<void> {
  const current = await getAccountRole(sql, userId);
  if (current && current !== wanted) {
    throw new AppError(
      "forbidden",
      "account.one_role",
      `This is ${WHAT[current]}. Each account can only be one thing, so please sign up with a different email for this.`,
    );
  }
}
