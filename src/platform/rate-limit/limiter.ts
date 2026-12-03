import "server-only";
import { db } from "@/platform/db";

export type RateLimitScope = "maps.place_search" | "orders.quote" | "sends.quote";

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

/**
 * Consume one request from a fixed-window bucket stored in Postgres.
 * The single upsert is atomic, so concurrent Vercel instances share the same
 * counter rather than each maintaining an independent in-memory limit.
 */
export async function consumeRateLimit(
  scope: RateLimitScope,
  subjectId: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowSeconds) || windowSeconds < 1) {
    throw new Error("Invalid rate limit configuration.");
  }

  const [bucket] = await db()<{
    request_count: number;
    window_started_at: Date;
  }[]> `
    insert into platform.rate_limit_buckets
      (scope, subject_id, window_started_at, request_count, expires_at)
    values
      (${scope}, ${subjectId}, now(), 1, now() + make_interval(secs => ${windowSeconds}))
    on conflict (scope, subject_id) do update
    set
      window_started_at = case
        when platform.rate_limit_buckets.window_started_at + make_interval(secs => ${windowSeconds}) <= now()
          then now()
        else platform.rate_limit_buckets.window_started_at
      end,
      request_count = case
        when platform.rate_limit_buckets.window_started_at + make_interval(secs => ${windowSeconds}) <= now()
          then 1
        else platform.rate_limit_buckets.request_count + 1
      end,
      expires_at = now() + make_interval(secs => ${windowSeconds})
    returning request_count, window_started_at
  `;

  if (!bucket) throw new Error("Rate limit counter was not returned.");

  const resetsAt = bucket.window_started_at.getTime() + windowSeconds * 1000;
  const retryAfterSeconds = Math.max(1, Math.ceil((resetsAt - Date.now()) / 1000));
  return {
    allowed: bucket.request_count <= limit,
    remaining: Math.max(0, limit - bucket.request_count),
    retryAfterSeconds,
  };
}
