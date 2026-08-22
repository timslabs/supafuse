import { describe, expect, it } from "vitest"
import { resolveGuardConfig } from "../src/config/resolveConfig"
import { createGuardedFetch } from "../src/fetch/createGuardedFetch"
import type { GuardEvent } from "../src/types"
import {
  PROJECT_URL,
  anonHeaders,
  createMockFetch,
  createTestGuard,
  jsonResponse,
  restUrl,
} from "./helpers"

describe("supabase.guard", () => {
  it("invalidateTable drops cached reads for that table", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    await guard.controller.invalidateTable("products")
    await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(mock.calls).toBe(2)
  })

  it("invalidate drops keys matching a cache tag", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    await guard.controller.invalidate(["table:public.products"])
    await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(mock.calls).toBe(2)
  })

  it("clearCache empties the adapter", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect((await guard.controller.inspect()).entries).toHaveLength(1)

    await guard.controller.clearCache()
    expect((await guard.controller.inspect()).entries).toHaveLength(0)

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(mock.calls).toBe(2)
  })

  it("resetStats zeros counters and the event log", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(guard.controller.stats().cacheHits).toBe(1)

    guard.controller.resetStats()
    expect(guard.controller.stats()).toMatchObject({
      cacheHits: 0,
      cacheMisses: 0,
      networkRequests: 0,
      interceptedRequests: 0,
    })
    expect((await guard.controller.inspect()).recentEvents).toEqual([])
  })

  it("disconnect stops realtime subscriptions", async () => {
    let removed = 0
    const host = {
      channel() {
        return {
          on() {
            return this
          },
          subscribe() {
            return "ok"
          },
        }
      },
      removeChannel() {
        removed += 1
        return "ok"
      },
    }
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createGuardedFetch(
      mock.fetch,
      resolveGuardConfig(PROJECT_URL, { cache: { realtimeInvalidation: true } })
    )
    guard.attachRealtime(host)
    await guard.controller.disconnect()
    expect(removed).toBe(1)
    await guard.controller.disconnect()
  })
})

describe("hooks", () => {
  it("fires onCacheHit and onInvalidation", async () => {
    const hits: GuardEvent[] = []
    const invalidations: GuardEvent[] = []
    const mock = createMockFetch((request) => {
      if (request.method === "DELETE") {
        return new Response(null, { status: 204 })
      }
      return jsonResponse([{ id: 1 }])
    })
    const guard = createTestGuard(mock, {
      hooks: {
        onCacheHit(event) {
          hits.push(event)
        },
        onInvalidation(event) {
          invalidations.push(event)
        },
      },
    })

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    await guard.fetch(restUrl("products"), {
      method: "DELETE",
      headers: anonHeaders(),
    })

    expect(hits).toHaveLength(1)
    expect(hits[0]?.table).toBe("products")
    expect(invalidations[0]?.table).toBe("products")
    expect(invalidations[0]?.source).toBe("mutation")
  })

  it("fires onRateLimited", async () => {
    const limited: GuardEvent[] = []
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        rateLimit: { requests: 1, window: 60 },
      },
      hooks: {
        onRateLimited(event) {
          limited.push(event)
        },
      },
    })

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    const response = await guard.fetch(restUrl("categories"), { headers: anonHeaders() })
    expect(response.status).toBe(429)
    expect(limited[0]?.source).toBe("ratelimit")
  })

  it("fires onError when the cache adapter fails", async () => {
    const errors: unknown[] = []
    const { FailingCacheAdapter } = await import("./helpers")
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: { adapter: new FailingCacheAdapter() },
      hooks: {
        onError(event) {
          errors.push(event.error)
        },
      },
    })

    const response = await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(response.status).toBe(200)
    expect(errors.length).toBeGreaterThan(0)
  })
})
