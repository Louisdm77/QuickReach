import "server-only";
import { headers } from "next/headers";
import { isValidRequestId, requestId as newRequestId } from "../ids";

/** The request id set by src/proxy.ts, for stamping logs, audit rows and history. */
export async function currentRequestId(): Promise<string> {
  const h = await headers();
  const id = h.get("x-request-id");
  return id && isValidRequestId(id) ? id : newRequestId();
}
