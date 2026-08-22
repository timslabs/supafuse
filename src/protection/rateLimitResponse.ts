import type { GuardEvent } from "../types"

export type LimitDecision = {
  allowed: boolean
  reason?: "rate_limit" | "budget" | "concurrency" | "bytes"
  limit?: number
  remaining?: number
  retryAfterSeconds?: number
}

export function createLimitResponse(decision: LimitDecision, event: GuardEvent): Response {
  const retryAfter = String(decision.retryAfterSeconds ?? 1)
  const message =
    decision.reason === "concurrency"
      ? "Too many concurrent Supabase requests."
      : decision.reason === "bytes"
        ? "Hourly Supabase egress budget exceeded."
        : decision.reason === "budget"
          ? "Per-minute Supabase request budget exceeded."
          : "Supabase request rate limit exceeded."

  return new Response(
    JSON.stringify({
      code: "SUPAFUSE_RATE_LIMITED",
      message: `[supafuse] ${message}`,
      details: {
        reason: decision.reason,
        limit: decision.limit,
        remaining: decision.remaining ?? 0,
        table: event.table,
      },
      hint: "Run createGuardedClient on the server and raise protection.rateLimit only if your Supabase plan allows it.",
    }),
    {
      status: 429,
      statusText: "Too Many Requests",
      headers: {
        "content-type": "application/json",
        "retry-after": retryAfter,
        "x-supafuse-reason": decision.reason ?? "rate_limit",
      },
    }
  )
}
