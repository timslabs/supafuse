import type { NormalizedRequest } from "../types"
import { getHeader, headersToRecord, pickSemanticHeaders } from "../utils/headers"
import { createAuthContext } from "./authFingerprint"
import { normalizeUrl } from "./normalizeUrl"

export async function normalizeRequest(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<NormalizedRequest> {
  const request =
    input instanceof Request ? new Request(input, init) : new Request(input, init)

  const url = normalizeUrl(request.url)
  const rawHeaders = headersToRecord(request.headers)
  const method = request.method.toUpperCase()
  const canHaveBody = method !== "GET" && method !== "HEAD"
  const body = canHaveBody ? await request.clone().arrayBuffer() : null

  return {
    method,
    url: request.url,
    origin: url.origin,
    pathname: url.pathname,
    normalizedQuery: url.query,
    rawHeaders,
    semanticHeaders: pickSemanticHeaders(rawHeaders),
    body: body && body.byteLength > 0 ? body : null,
    signal: init?.signal ?? request.signal,
    auth: await createAuthContext(getHeader(rawHeaders, "authorization")),
  }
}
