import { describe, expect, it, vi } from "vitest"
import { createGuardedClient } from "../src/client/createGuardedClient"
import { RedisRateLimitStore } from "../src/protection/RedisRateLimitStore"
import { parseWindowSeconds } from "../src/protection/window"
import type { RedisLike } from "../src/cache/RedisCacheAdapter"
import {
  ANON_KEY,
  PROJECT_URL,
  anonHeaders,
  createMockFetch,
  createTestGuard,
  delay,
  jsonResponse,
  restUrl,
  userHeaders,
} from "./helpers"

describe("server-side protection", () => {
  it("blocks extra network requests so Supabase is not capped", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        rateLimit: { requests: 2, window: "1m" },
      },
    })

    expect((await guard.fetch(restUrl("products", "id=eq.1"), { headers: anonHeaders() })).status).toBe(200)
    expect((await guard.fetch(restUrl("products", "id=eq.2"), { headers: anonHeaders() })).status).toBe(200)
    const limited = await guard.fetch(restUrl("products", "id=eq.3"), { headers: anonHeaders() })

    expect(limited.status).toBe(429)
    expect(await limited.json()).toMatchObject({ code: "SUPAFUSE_RATE_LIMITED" })
    expect(mock.calls).toBe(2)
    expect(guard.controller.stats().rateLimited).toBe(1)
  })

  it("does not count cache hits against the Supabase budget", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      protection: {
        rateLimit: { requests: 1, window: 60 },
      },
    })

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    const cached = await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(cached.status).toBe(200)
    expect(mock.calls).toBe(1)
    expect(guard.controller.stats().rateLimited).toBe(0)
  })

  it("does not double-count a deduped in-flight request", async () => {
    const mock = createMockFetch(async () => {
      await delay(30)
      return jsonResponse([{ id: 1 }])
    })
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        rateLimit: { requests: 1, window: 60 },
      },
    })

    const [first, second] = await Promise.all([
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
    ])

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(mock.calls).toBe(1)
    expect(guard.controller.stats().rateLimited).toBe(0)
  })

  it("keeps separate budgets for different users", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        rateLimit: { requests: 1, window: 60, scope: ["project", "user"] },
      },
    })

    expect(
      (await guard.fetch(restUrl("orders"), { headers: userHeaders("user-a") })).status
    ).toBe(200)
    expect(
      (await guard.fetch(restUrl("orders"), { headers: userHeaders("user-b") })).status
    ).toBe(200)
    expect(
      (await guard.fetch(restUrl("orders"), { headers: userHeaders("user-a") })).status
    ).toBe(429)
    expect(mock.calls).toBe(2)
  })

  it("rejects overflow concurrent Supabase requests", async () => {
    const mock = createMockFetch(async () => {
      await delay(40)
      return jsonResponse([{ id: 1 }])
    })
    const guard = createTestGuard(mock, {
      cache: false,
      dedupe: false,
      protection: {
        maxConcurrentRequests: 1,
      },
    })

    const first = guard.fetch(restUrl("products", "id=eq.1"), { headers: anonHeaders() })
    await delay(5)
    const second = await guard.fetch(restUrl("products", "id=eq.2"), { headers: anonHeaders() })
    expect(second.status).toBe(429)
    expect((await first).status).toBe(200)
    expect(guard.controller.stats().concurrencyRejected).toBe(1)
  })

  it("enforces a per-minute request budget", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        budget: { maxRequestsPerMinute: 1 },
      },
    })

    expect((await guard.fetch(restUrl("products"), { headers: anonHeaders() })).status).toBe(200)
    const limited = await guard.fetch(restUrl("categories"), { headers: anonHeaders() })
    expect(limited.status).toBe(429)
    expect(guard.controller.stats().budgetExceeded).toBe(1)
  })

  it("enforces an hourly response-byte budget", async () => {
    const mock = createMockFetch(() => jsonResponse({ payload: "x".repeat(80) }))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        budget: { maxBytesPerHour: 50 },
      },
    })

    expect((await guard.fetch(restUrl("products"), { headers: anonHeaders() })).status).toBe(200)
    const limited = await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(limited.status).toBe(429)
    expect(limited.headers.get("x-supafuse-reason")).toBe("bytes")
  })

  it("can warn instead of blocking while limits are tuned", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        rateLimit: { requests: 1, window: 60 },
        onExceeded: "warn",
      },
    })

    await guard.fetch(restUrl("products", "a=1"), { headers: anonHeaders() })
    const allowed = await guard.fetch(restUrl("products", "a=2"), { headers: anonHeaders() })
    expect(allowed.status).toBe(200)
    expect(mock.calls).toBe(2)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("surfaces the 429 through supabase-js", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const supabase = createGuardedClient(PROJECT_URL, ANON_KEY, {
      global: { fetch: mock.fetch },
      cache: false,
      protection: {
        rateLimit: { requests: 1, window: 60 },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })

    const first = await supabase.from("products").select("*")
    const second = await supabase.from("products").select("id")

    expect(first.error).toBeNull()
    expect(second.error).toBeTruthy()
    expect(second.error?.message).toContain("rate limit")
    expect(mock.calls).toBe(1)
  })

  it("shares counters through a Redis-like store", async () => {
    const store = new RedisRateLimitStore(createMemoryRedis())
    expect(await store.increment("project:a", 60)).toBe(1)
    expect(await store.increment("project:a", 60)).toBe(2)
    expect(await store.peek("project:a")).toBe(2)
  })

  it("parses duration windows", () => {
    expect(parseWindowSeconds("30s")).toBe(30)
    expect(parseWindowSeconds("1m")).toBe(60)
    expect(parseWindowSeconds("1h")).toBe(3600)
    expect(parseWindowSeconds(15)).toBe(15)
    expect(() => parseWindowSeconds("1d")).toThrow(/Invalid rate-limit window/)
    expect(() => parseWindowSeconds(0)).toThrow(/positive duration/)
  })

  it("exposes protection settings on inspect", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      protection: {
        rateLimit: { requests: 10, window: "1m" },
      },
    })
    const report = await guard.controller.inspect()
    expect(report.protection.rateLimit).toEqual({
      requests: 10,
      windowSeconds: 60,
      count: "network",
    })
  })

  it("counts cache hits when rateLimit.count is all", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      protection: {
        rateLimit: { requests: 1, window: 60, count: "all" },
      },
    })

    expect((await guard.fetch(restUrl("products"), { headers: anonHeaders() })).status).toBe(200)
    const limited = await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(limited.status).toBe(429)
    expect(mock.calls).toBe(1)
    expect(guard.controller.stats().rateLimited).toBe(1)
  })

  it("scopes limits by client IP", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        rateLimit: { requests: 1, window: 60, scope: ["ip"] },
      },
    })

    expect(
      (
        await guard.fetch(restUrl("products"), {
          headers: anonHeaders({ "x-forwarded-for": "1.1.1.1, 10.0.0.1" }),
        })
      ).status
    ).toBe(200)
    expect(
      (
        await guard.fetch(restUrl("products"), {
          headers: anonHeaders({ "x-forwarded-for": "8.8.8.8" }),
        })
      ).status
    ).toBe(200)
    expect(
      (
        await guard.fetch(restUrl("products"), {
          headers: anonHeaders({ "x-forwarded-for": "1.1.1.1" }),
        })
      ).status
    ).toBe(429)
    expect(mock.calls).toBe(2)
  })

  it("scopes limits by table", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        rateLimit: { requests: 1, window: 60, scope: ["table"] },
      },
    })

    expect((await guard.fetch(restUrl("products"), { headers: anonHeaders() })).status).toBe(200)
    expect((await guard.fetch(restUrl("categories"), { headers: anonHeaders() })).status).toBe(200)
    expect((await guard.fetch(restUrl("products"), { headers: anonHeaders() })).status).toBe(429)
    expect(mock.calls).toBe(2)
  })

  it("fails open when the rate-limit store throws", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        rateLimit: {
          requests: 1,
          window: 60,
          store: {
            async increment() {
              throw new Error("redis down")
            },
          },
        },
      },
    })

    const response = await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(response.status).toBe(200)
    expect(mock.calls).toBe(1)
  })

  it("throws when protection.strict is set and the store fails", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, {
      cache: false,
      protection: {
        strict: true,
        rateLimit: {
          requests: 1,
          window: 60,
          store: {
            async increment() {
              throw new Error("redis down")
            },
          },
        },
      },
    })

    await expect(
      guard.fetch(restUrl("products"), { headers: anonHeaders() })
    ).rejects.toThrow("redis down")
    expect(mock.calls).toBe(0)
  })
})

function createMemoryRedis(): RedisLike {
  const store = new Map<string, string>()
  return {
    async get(key) {
      return store.get(key) ?? null
    },
    async set(key, value) {
      store.set(key, value)
    },
    async del(...keys) {
      for (const key of keys) {
        store.delete(key)
      }
    },
    async expire() {
      return 1
    },
    async incr(key) {
      const next = Number(store.get(key) ?? "0") + 1
      store.set(key, String(next))
      return next
    },
    async incrby(key, amount) {
      const next = Number(store.get(key) ?? "0") + amount
      store.set(key, String(next))
      return next
    },
  }
}
