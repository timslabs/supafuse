import { describe, expect, it, vi } from "vitest"
import { MemoryCacheAdapter } from "../src/cache/MemoryCacheAdapter"
import {
  PROJECT_URL,
  anonHeaders,
  createMockFetch,
  createTestGuard,
  delay,
  jsonResponse,
  restUrl,
} from "./helpers"

describe("memory cache", () => {
  it("returns a completed eligible query from cache within TTL", async () => {
    const mock = createMockFetch(() =>
      jsonResponse([{ id: 1 }], { headers: { "content-range": "0-0/1" } })
    )
    const guard = createTestGuard(mock, { cache: { ttl: 30 } })

    const first = await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    const second = await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(mock.calls).toBe(1)
    expect(await first.json()).toEqual([{ id: 1 }])
    expect(await second.json()).toEqual([{ id: 1 }])
    expect(second.headers.get("content-range")).toBe("0-0/1")
    expect(guard.controller.stats()).toMatchObject({
      cacheHits: 1,
      cacheMisses: 1,
      networkRequests: 1,
    })
  })

  it("expires entries after TTL", async () => {
    vi.useFakeTimers()
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, { cache: { ttl: 1 } })

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    await vi.advanceTimersByTimeAsync(1100)
    await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(mock.calls).toBe(2)
    vi.useRealTimers()
  })

  it("evicts oldest entries when the memory cache is bounded", async () => {
    const adapter = new MemoryCacheAdapter({ maxEntries: 2 })
    await adapter.set("a", entry("a"))
    await adapter.set("b", entry("b"))
    await adapter.set("c", entry("c"))

    expect(adapter.size()).toBe(2)
    expect(await adapter.get("a")).toBeNull()
    expect(await adapter.get("b")).not.toBeNull()
    expect(await adapter.get("c")).not.toBeNull()
  })

  it("preserves status, headers, and body on a cache hit", async () => {
    const mock = createMockFetch(() =>
      jsonResponse([{ id: 4 }], {
        status: 206,
        headers: {
          "content-range": "0-0/4",
          "content-type": "application/json; charset=utf-8",
        },
      })
    )
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    const cached = await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(cached.status).toBe(206)
    expect(cached.headers.get("content-range")).toBe("0-0/4")
    expect(cached.headers.get("content-type")).toContain("application/json")
    expect(await cached.json()).toEqual([{ id: 4 }])
  })

  it("falls through to Supabase when the cache adapter fails", async () => {
    const { FailingCacheAdapter } = await import("./helpers")
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: { adapter: new FailingCacheAdapter() },
    })

    const response = await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([{ id: 1 }])
    expect(mock.calls).toBe(1)
  })

  it("prevents a local cache stampede with in-flight dedupe", async () => {
    const mock = createMockFetch(async () => {
      await delay(30)
      return jsonResponse([{ id: 1 }])
    })
    const guard = createTestGuard(mock)

    await Promise.all(
      Array.from({ length: 20 }, () =>
        guard.fetch(restUrl("products"), { headers: anonHeaders() })
      )
    )

    expect(mock.calls).toBe(1)
    expect(guard.controller.stats().dedupeHits).toBe(19)
  })

  it("does not cache error responses", async () => {
    const mock = createMockFetch(() => jsonResponse({ message: "nope" }, { status: 500 }))
    const guard = createTestGuard(mock)

    const first = await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    const second = await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(first.status).toBe(500)
    expect(second.status).toBe(500)
    expect(mock.calls).toBe(2)
    expect(guard.controller.stats().cacheHits).toBe(0)
  })

  it("throws when cache.strict is set and the adapter fails", async () => {
    const { FailingCacheAdapter } = await import("./helpers")
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: { adapter: new FailingCacheAdapter(), strict: true },
    })

    await expect(
      guard.fetch(restUrl("products"), { headers: anonHeaders() })
    ).rejects.toThrow("cache unavailable")
    expect(mock.calls).toBe(0)
  })

  it("passes Auth, Storage, and Functions through without caching", async () => {
    const mock = createMockFetch(() => jsonResponse({ ok: true }))
    const guard = createTestGuard(mock)
    const headers = anonHeaders()

    await guard.fetch(`${PROJECT_URL}/auth/v1/user`, { headers })
    await guard.fetch(`${PROJECT_URL}/auth/v1/user`, { headers })
    await guard.fetch(`${PROJECT_URL}/storage/v1/object/list`, { headers })
    await guard.fetch(`${PROJECT_URL}/functions/v1/hello`, { headers })

    expect(mock.calls).toBe(4)
    expect(guard.controller.stats().cacheHits).toBe(0)
  })
})

function entry(id: string) {
  return {
    status: 200,
    statusText: "OK",
    headers: { "content-type": "application/json" },
    body: new TextEncoder().encode(id).buffer,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30_000,
    tags: ["table:products"],
  }
}
