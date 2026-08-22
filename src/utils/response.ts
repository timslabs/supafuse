import type { BufferedResponse, CacheEntry } from "../types"
import { bodyToArrayBuffer } from "./bytes"

const EMPTY_BODY_STATUSES = new Set([204, 205, 304])

export async function bufferResponse(response: Response): Promise<BufferedResponse> {
  const body = await response.arrayBuffer()
  const headers: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value
  })

  return {
    status: response.status,
    statusText: response.statusText,
    headers,
    body,
  }
}

export function bufferedToResponse(buffered: BufferedResponse): Response {
  const canHaveBody =
    !EMPTY_BODY_STATUSES.has(buffered.status) && buffered.body.byteLength > 0

  return new Response(canHaveBody ? buffered.body : null, {
    status: buffered.status,
    statusText: buffered.statusText,
    headers: buffered.headers,
  })
}

export function cacheEntryToBuffered(entry: CacheEntry): BufferedResponse {
  return {
    status: entry.status,
    statusText: entry.statusText,
    headers: entry.headers,
    body: bodyToArrayBuffer(entry.body),
  }
}

export function createAbortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError")
}

export function isSuccessfulReadStatus(status: number): boolean {
  return status === 200 || status === 206
}

export function isSuccessfulMutationStatus(status: number): boolean {
  return status >= 200 && status < 300
}
