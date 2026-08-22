import type { NormalizedRequest, RateLimitScope, RequestClassification } from "../types"
import { getHeader } from "../utils/headers"

export function createProtectionKey(
  projectId: string,
  request: NormalizedRequest,
  classification: RequestClassification,
  scope: RateLimitScope[]
): string {
  const parts = ["v1"]

  for (const dimension of scope) {
    if (dimension === "project") {
      parts.push(`project:${projectId}`)
    }
    if (dimension === "user") {
      parts.push(`user:${request.auth.fingerprint}`)
    }
    if (dimension === "ip") {
      parts.push(`ip:${clientIp(request.rawHeaders)}`)
    }
    if (dimension === "table") {
      parts.push(`table:${classification.schema ?? "public"}.${classification.table ?? "unknown"}`)
    }
  }

  return parts.join("|")
}

export function clientIp(headers: Record<string, string>): string {
  const forwarded = getHeader(headers, "x-forwarded-for")
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown"
  }
  return (
    getHeader(headers, "cf-connecting-ip") ||
    getHeader(headers, "x-real-ip") ||
    "unknown"
  )
}
