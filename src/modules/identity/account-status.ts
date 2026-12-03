/** Only active accounts may receive an application actor. */
export function isActiveAccountStatus(status: string | null | undefined): boolean {
  return status === "active";
}
