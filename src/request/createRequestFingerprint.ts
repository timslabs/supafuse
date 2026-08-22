import type { NormalizedRequest, ResolvedGuardConfig } from "../types"
import { sha256Hex } from "../utils/hash"
import { canonicalizeSemanticHeaders } from "../utils/headers"
import { rebuildUrl } from "./normalizeUrl"

export async function createRequestFingerprint(
  request: NormalizedRequest,
  config: Pick<ResolvedGuardConfig, "projectId">
): Promise<string> {
  const canonical = [
    "version:v1",
    `project:${config.projectId}`,
    `method:${request.method}`,
    `path:${request.pathname}`,
    `query:${request.normalizedQuery}`,
    `auth:${request.auth.fingerprint}`,
    `headers:${canonicalizeSemanticHeaders(request.semanticHeaders)}`,
    `body:${request.body ? await sha256Hex(request.body) : ""}`,
  ].join("\n")

  const hash = await sha256Hex(canonical)
  return `sf:v1:${hash}`
}

export function describeRequest(request: NormalizedRequest): string {
  return `${request.method} ${rebuildUrl(
    request.origin,
    request.pathname,
    request.normalizedQuery
  )}`
}
