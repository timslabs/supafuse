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

  it("deletes each tag key on its own so a cluster client avoids CROSSSLOT", async () => {
    const redis = createMemoryRedis()
    const batches: string[][] = []
    const del = redis.del.bind(redis)
    redis.del = async (...keys) => {
      batches.push(keys)
      return del(...keys)
    }
    const adapter = new RedisCacheAdapter(redis)

    await adapter.set("k1", entry("products", "one"), 30)
    await adapter.deleteByTags(["table:public.products", "table:products"])

    expect(batches.every((keys) => keys.length === 1)).toBe(true)
    expect(batches.map((keys) => keys[0])).toEqual(
      expect.arrayContaining(["sf:tag:table:public.products", "sf:tag:table:products"])
    )
  })

  it("sends cache writes through pipeline() in one exec", async () => {
    const commands: string[][] = []
    let directCalls = 0
    const redis = {
      async get() {
        directCalls += 1
        return null
      },
      async set() {
        directCalls += 1
        return "OK"
      },
      async del() {
        directCalls += 1
      },
      async expire() {
        directCalls += 1
        return 1
      },
      async sadd() {
        directCalls += 1
        return 1
      },
      pipeline() {
        const batch: string[][] = []
        const api = {
          set(key: string, value: string) {
            batch.push(["SET", key, value])
            return api
          },
          expire(key: string, seconds: number) {
            batch.push(["EXPIRE", key, String(seconds)])
            return api
          },
          sadd(key: string, member: string) {
            batch.push(["SADD", key, member])
            return api
          },
          async exec() {
            commands.push(...batch)
            return batch.map(() => [null, "OK"])
          },
        }
        return api
      },
    }
    const adapter = new RedisCacheAdapter(redis)
    const value = entry("products", "one")
    value.tags = ["table:public.products", "table:products"]

    await adapter.set("k1", value, 30)

    expect(directCalls).toBe(0)
    expect(commands.map((command) => command[0])).toEqual([
      "SET",
      "EXPIRE",
      "SADD",
      "EXPIRE",
      "SADD",
      "EXPIRE",
    ])
    expect(commands[0]?.slice(1, 2)).toEqual(["sf:entry:k1"])
    expect(commands[1]?.slice(1)).toEqual(["sf:entry:k1", "30"])
    expect(commands[2]?.slice(1)).toEqual(["sf:tag:table:public.products", "k1"])
    expect(commands[4]?.slice(1)).toEqual(["sf:tag:table:products", "k1"])
  })

  it("throws the first pipeline command error", async () => {
    const redis = {
      async get() {
        return null
      },
      async set() {
        return "OK"
      },
      async del() {},
      pipeline() {
        return {
          set() {
            return this
          },
          async exec() {
            return [[new Error("READONLY"), null]]
          },
        }
      },
    }
    const adapter = new RedisCacheAdapter(redis)

    await expect(adapter.set("k1", entry("products", "one"), 30)).rejects.toThrow("READONLY")
  })

  it("does not wait for each Redis reply when the client has no pipeline", async () => {
    let inFlight = 0
    let maxInFlight = 0
    const started: string[] = []
    const run = async (name: string) => {
      started.push(name)
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 15))
      inFlight -= 1
    }
    const redis: RedisLike = {
      async get() {
        return null
      },
      set: () => run("set"),
      async del() {},
      expire: () => run("expire"),
      sadd: () => run("sadd"),
    }
    const adapter = new RedisCacheAdapter(redis)
    const value = entry("products", "one")
    value.tags = ["table:public.products", "table:products"]

    await adapter.set("k1", value, 30)

    expect(started).toEqual(["set", "expire", "sadd", "expire", "sadd", "expire"])
    expect(maxInFlight).toBe(6)
  })

  it.each([
    ["+1 ms each way", 2.52],
    ["+3 ms each way", 7.92],
  ] as const)(
    "cold-miss write with %s stays within one round trip",
    async (_profile, rttMs) => {
      const serial = await median(5, () => serialRoundTrips(rttMs, COLD_MISS_COMMANDS))
      const pipelined = await median(5, async () => {
        const redis = createDelayedPipelineRedis(rttMs)
        const adapter = new RedisCacheAdapter(redis)
        const started = performance.now()
        await adapter.set("k1", coldMissEntry(), 300)
        expect(redis.execs).toBe(1)
        expect(redis.queued).toBe(COLD_MISS_COMMANDS)
        return performance.now() - started
      })
      const overlapped = await median(5, async () => {
        const redis = createDelayedRedis(rttMs)
        const adapter = new RedisCacheAdapter(redis)
        const started = performance.now()
        await adapter.set("k1", coldMissEntry(), 300)
        expect(redis.commands).toBe(COLD_MISS_COMMANDS)
        return performance.now() - started
      })

      expect(pipelined / serial).toBeLessThan(1 / 3)
      expect(overlapped / serial).toBeLessThan(1 / 3)
    }
  )
})

describe("UpstashCacheAdapter", () => {
  it("uses the Upstash HTTP API instead of embedding a Redis library", async () => {
    const store = new Map<string, string>()
    const sets = new Map<string, Set<string>>()

    const adapter = new UpstashCacheAdapter({
      url: "https://example.upstash.io/",
      token: "upstash-token",
      fetch: async (input, init) => {
        expect(String(input)).toBe("https://example.upstash.io/pipeline")
        const commands = JSON.parse(String(init?.body)) as (string | number)[][]
        const results = commands.map((command) => applyCommand(store, sets, command))
        return new Response(JSON.stringify(results.map((result) => ({ result }))), {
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

  it("throws the per-command Upstash error", async () => {
    const adapter = new UpstashCacheAdapter({
      url: "https://example.upstash.io",
      token: "upstash-token",
      fetch: async () =>
        new Response(JSON.stringify([{ error: "WRONGTYPE" }]), { status: 200 }),
    })

    await expect(adapter.get("k1")).rejects.toThrow("[supafuse] Upstash GET error: WRONGTYPE")
  })
})

const COLD_MISS_COMMANDS = 14

function coldMissEntry(): CacheEntry {
  const value = entry("products", "x".repeat(4109))
  value.tags = [
    "project:xyz",
    "user:anon",
    "schema:public",
    "table:public.products",
    "table:products",
    "operation:select",
  ]
  return value
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function serialRoundTrips(rttMs: number, count: number): Promise<number> {
  const started = performance.now()
  for (let index = 0; index < count; index += 1) {
    await delay(rttMs)
  }
  return performance.now() - started
}

async function median(samples: number, run: () => Promise<number>): Promise<number> {
  const values: number[] = []
  for (let index = 0; index < samples; index += 1) {
    values.push(await run())
  }
  values.sort((left, right) => left - right)
  return values[Math.floor(samples / 2)] ?? 0
}

function createDelayedRedis(rttMs: number): RedisLike & { commands: number } {
  const redis = {
    commands: 0,
    async get() {
      return null
    },
    async set() {
      redis.commands += 1
      await delay(rttMs)
      return "OK"
    },
    async del() {},
    async expire() {
      redis.commands += 1
      await delay(rttMs)
      return 1
    },
    async sadd() {
      redis.commands += 1
      await delay(rttMs)
      return 1
    },
  }
  return redis
}

function createDelayedPipelineRedis(rttMs: number): RedisLike & { execs: number; queued: number } {
  const redis = {
    execs: 0,
    queued: 0,
    async get() {
      return null
    },
    async set() {
      throw new Error("cache write used a direct SET")
    },
    async del() {},
    pipeline() {
      const batch: string[] = []
      const api = {
        set() {
          batch.push("SET")
          return api
        },
        expire() {
          batch.push("EXPIRE")
          return api
        },
        sadd() {
          batch.push("SADD")
          return api
        },
        async exec() {
          redis.queued += batch.length
          redis.execs += 1
          await delay(rttMs)
          return batch.map(() => [null, "OK"] as [null, string])
        },
      }
      return api
    },
  }
  return redis
}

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
