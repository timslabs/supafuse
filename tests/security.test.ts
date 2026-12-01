import { describe, expect, it, vi } from "vitest"
import { extractBearerToken } from "../src/utils/jwt"
import { decodeJwtPayload } from "../src/utils/jwt"
import {
  ANON_KEY,
  anonHeaders,
  createMockFetch,
  createTestGuard,
  jsonResponse,
  restUrl,
  serviceRoleToken,
  userHeaders,
  userToken,
} from "./helpers"

describe("cache safety", () => {
  it("does not share cached rows between authenticated users", async () => {
    const mock = createMockFetch((request) => {
      const token = extractBearerToken(request.headers.get("authorization") ?? "") ?? ""
      const payload = decodeJwtPayload(token)
      return jsonResponse([{ owner: payload?.sub ?? "unknown" }])
    })
    const guard = createTestGuard(mock, { cache: { cacheAuthenticated: true } })

    const first = await guard.fetch(restUrl("orders"), {
      headers: userHeaders("user-a"),
    })
    const second = await guard.fetch(restUrl("orders"), {
      headers: userHeaders("user-b"),
    })

    expect(mock.calls).toBe(2)
    expect(await first.json()).toEqual([{ owner: "user-a" }])
    expect(await second.json()).toEqual([{ owner: "user-b" }])
  })

  it("does not share anonymous cache with an authenticated user", async () => {
    const mock = createMockFetch((request) => {
      const auth = request.headers.get("authorization") ?? ""
      return jsonResponse([{ kind: auth.includes('"role":"anon"') ? "anon" : "user" }])
    })
    const guard = createTestGuard(mock, { cache: { cacheAuthenticated: true } })

    await guard.fetch(restUrl("orders"), { headers: anonHeaders() })
    await guard.fetch(restUrl("orders"), { headers: userHeaders("user-a") })

    expect(mock.calls).toBe(2)
  })

  it("caches reads that send an sb_publishable key", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock)
    const headers = {
      authorization: "Bearer sb_publishable_example",
      apikey: "sb_publishable_example",
    }

    await guard.fetch(restUrl("products"), { headers })
    await guard.fetch(restUrl("products"), {
      headers: {
        authorization: "Bearer sb_publishable_other",
        apikey: "sb_publishable_other",
      },
    })

    expect(mock.calls).toBe(1)
    expect(guard.controller.stats().cacheHits).toBe(1)
  })

  it("does not cache reads that send an sb_secret key", async () => {
    const mock = createMockFetch(() => jsonResponse([{ secret: true }]))
    const guard = createTestGuard(mock)
    const headers = {
      authorization: "Bearer sb_secret_example",
      apikey: "sb_secret_example",
    }

    await guard.fetch(restUrl("orders"), { headers })
    await guard.fetch(restUrl("orders"), { headers })

    expect(mock.calls).toBe(2)
  })

  it("does not cache service-role responses", async () => {
    const mock = createMockFetch(() => jsonResponse([{ secret: true }]))
    const guard = createTestGuard(mock)

    const headers = {
      authorization: `Bearer ${serviceRoleToken()}`,
      apikey: "service-role-key",
    }

    await guard.fetch(restUrl("orders"), { headers })
    await guard.fetch(restUrl("orders"), { headers })

    expect(mock.calls).toBe(2)
  })

  it("does not log JWTs, API keys, or authorization headers", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const token = userToken("user-secret")

    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      debug: true,
      cache: { cacheAuthenticated: true },
    })

    await guard.fetch(restUrl("orders"), {
      headers: {
        authorization: `Bearer ${token}`,
        apikey: ANON_KEY,
      },
    })

    const output = [...info.mock.calls, ...warn.mock.calls].flat().join(" ")
    expect(output).not.toContain(token)
    expect(output).not.toContain("user-secret")
    expect(output).not.toContain(ANON_KEY)
    expect(output).not.toContain("Bearer ")

    info.mockRestore()
    warn.mockRestore()
  })

  it("namespaces cache keys so they are not human-readable enumerations of private data", async () => {
    const events: string[] = []
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      hooks: {
        onCacheMiss(event) {
          if (event.cacheKey) {
            events.push(event.cacheKey)
          }
        },
      },
    })

    await guard.fetch(restUrl("orders"), { headers: anonHeaders() })
    expect(events[0]).toMatch(/^sf:v1:[a-f0-9]{64}$/)
  })

  it("caches a second read for the same authenticated user when opted in", async () => {
    const mock = createMockFetch(() => jsonResponse([{ owner: "user-a" }]))
    const guard = createTestGuard(mock, { cache: { cacheAuthenticated: true } })

    const first = await guard.fetch(restUrl("orders"), {
      headers: userHeaders("user-a"),
    })
    const second = await guard.fetch(restUrl("orders"), {
      headers: userHeaders("user-a"),
    })

    expect(mock.calls).toBe(1)
    expect(await first.json()).toEqual([{ owner: "user-a" }])
    expect(await second.json()).toEqual([{ owner: "user-a" }])
    expect(guard.controller.stats().cacheHits).toBe(1)
  })
})
