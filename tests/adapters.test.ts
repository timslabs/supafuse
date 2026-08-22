import { describe, expect, it } from "vitest"
import { RedisCacheAdapter, type RedisLike } from "../src/cache/RedisCacheAdapter"
import { UpstashCacheAdapter } from "../src/cache/UpstashCacheAdapter"
import type { CacheEntry } from "../src/types"

describe("RedisCacheAdapter", () => {
  it("stores and invalidates through a user-supplied Redis client", async () => {
    const redis = createMemoryRedis()
    const adapter = new RedisCacheAdapter(redis)
    const first = entry("products", "one")
    const second = entry("products", "two")

    await adapter.set("k1", first, 30)
    await adapter.set("k2", second, 30)

    expect((await adapter.get("k1"))?.status).toBe(200)
    await adapter.deleteByTags(["table:products"])
    expect(await adapter.get("k1")).toBeNull()
    expect(await adapter.get("k2")).toBeNull()
  })
})

describe("UpstashCacheAdapter", () => {
  it("uses the Upstash HTTP API instead of embedding a Redis library", async () => {
    const store = new Map<string, string>()
    const sets = new Map<string, Set<string>>()

    const adapter = new UpstashCacheAdapter({
      url: "https://example.upstash.io",
      token: "upstash-token",
      fetch: async (_input, init) => {
        const commands = JSON.parse(String(init?.body)) as (string | number)[][]
        const results = commands.map((command) => applyCommand(store, sets, command))
        return new Response(JSON.stringify({ result: results }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      },
    })

    await adapter.set("k1", entry("products", "one"), 30)
    expect((await adapter.get("k1"))?.metadata?.table).toBe("products")
    await adapter.deleteByTags(["table:products"])
    expect(await adapter.get("k1")).toBeNull()
  })
})

function entry(table: string, id: string): CacheEntry {
  return {
    status: 200,
    statusText: "OK",
    headers: { "content-type": "application/json" },
    body: new TextEncoder().encode(id).buffer,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30_000,
    staleUntil: Date.now() + 30_000,
    tags: [`table:${table}`],
    metadata: { table, responseBytes: id.length },
  }
}

function createMemoryRedis(): RedisLike {
  const store = new Map<string, string>()
  const sets = new Map<string, Set<string>>()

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
        sets.delete(key)
      }
    },
    async expire() {
      return 1
    },
    async sadd(key, member) {
      const set = sets.get(key) ?? new Set<string>()
      set.add(member)
      sets.set(key, set)
    },
    async smembers(key) {
      return [...(sets.get(key) ?? [])]
    },
    async srem(key, member) {
      sets.get(key)?.delete(member)
    },
  }
}

function applyCommand(
  store: Map<string, string>,
  sets: Map<string, Set<string>>,
  command: (string | number)[]
): unknown {
  const [op, key, ...rest] = command
  const name = String(key)
  switch (String(op)) {
    case "GET":
      return store.get(name) ?? null
    case "SET":
      store.set(name, String(rest[0]))
      return "OK"
    case "DEL":
      store.delete(name)
      for (const extra of rest) {
        store.delete(String(extra))
        sets.delete(String(extra))
      }
      sets.delete(name)
      return 1
    case "SADD":
      {
        const set = sets.get(name) ?? new Set<string>()
        set.add(String(rest[0]))
        sets.set(name, set)
        return 1
      }
    case "SMEMBERS":
      return [...(sets.get(name) ?? [])]
    case "SREM":
      sets.get(name)?.delete(String(rest[0]))
      return 1
    case "EXPIRE":
      return 1
    default:
      return null
  }
}
