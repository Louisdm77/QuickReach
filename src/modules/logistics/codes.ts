import "server-only";
import { randomInt } from "node:crypto";

/** A fresh 4-digit handover code. */
export function newHandoverCode(): string {
  return randomInt(0, 10_000).toString().padStart(4, "0");
}

/** Two different random 4-digit handover codes (pickup and delivery). */
export function twoDifferentCodes(): { pickup: string; dropoff: string } {
  const code = () => randomInt(0, 10_000).toString().padStart(4, "0");
  const pickup = code();
  let dropoff = code();
  while (dropoff === pickup) dropoff = code();
  return { pickup, dropoff };
}
