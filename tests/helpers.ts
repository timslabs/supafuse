import { resolveGuardConfig } from "../src/config/resolveConfig"
import { createGuardedFetch } from "../src/fetch/createGuardedFetch"
import type { CacheAdapter, CacheEntry, GuardOptions } from "../src/types"
import { encodeBase64Url } from "../src/utils/base64"

export const PROJECT_URL = "https://xyzcompany.supabase.co"

export function createJwt(payload: Record<string, unknown>): string {
  const header = encodeBase64Url(JSON.stringify({ alg: "none", typ: "JWT" }))
  const body = encodeBase64Url(JSON.stringify(payload))
  return `${header}.${body}.sig`
}

export function userToken(sub: string, extras: Record<string, unknown> = {}): string {
  return createJwt({
    sub,
    role: "authenticated",
    ...extras,
  })
}

export function anonToken(): string {
  return createJwt({ role: "anon", iss: "supabase" })
}

export const ANON_KEY = anonToken()

export function serviceRoleToken(): string {
  return createJwt({ role: "service_role", sub: "service" })
}

export function jsonResponse(
  data: unknown,
  init?: { status?: number; headers?: Record<string, string> }
): Response {
  return new Response(JSON.stringify(data), {
    status: init?.status ?? 200,
    statusText: "OK",
    headers: {
      "content-type": "application/json",
      "content-range": "0-0/1",
      ...init?.headers,
    },
  })
}

export function createMockFetch(
  handler: (request: Request, call: number) => Response | Promise<Response>
) {
  let calls = 0
  const requests: Request[] = []

  const fetchImpl: typeof fetch = async (input, init) => {
    calls += 1
    const request = new Request(input, init)
    requests.push(request)
    return handler(request, calls)
  }

  return {
    fetch: fetchImpl,
    get calls() {
      return calls
    },
    get requests() {
      return requests
    },
  }
}

export function restUrl(path: string, query = "select=*"): string {
  return `${PROJECT_URL}/rest/v1/${path}?${query}`
}

export function createTestGuard(
  mock: ReturnType<typeof createMockFetch>,
  options: GuardOptions = {}
) {
  const config = resolveGuardConfig(PROJECT_URL, options)
  return createGuardedFetch(mock.fetch, config)
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class FailingCacheAdapter implements CacheAdapter {
  async get(): Promise<CacheEntry | null> {
    throw new Error("cache unavailable")
  }
  async set(): Promise<void> {
    throw new Error("cache unavailable")
  }
  async delete(): Promise<void> {
    throw new Error("cache unavailable")
  }
  async deleteByTags(): Promise<void> {
    throw new Error("cache unavailable")
  }
  async clear(): Promise<void> {
    throw new Error("cache unavailable")
  }
}

export function anonHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    authorization: `Bearer ${anonToken()}`,
    apikey: ANON_KEY,
    ...extra,
  }
}

export function userHeaders(
  sub: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    authorization: `Bearer ${userToken(sub)}`,
    apikey: ANON_KEY,
    ...extra,
  }
}
