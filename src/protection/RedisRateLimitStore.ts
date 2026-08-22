import type { RedisLike } from "../cache/RedisCacheAdapter"
import type { RateLimitStore } from "../types"

export class RedisRateLimitStore implements RateLimitStore {
  private readonly prefix: string

  constructor(
    private readonly client: RedisLike,
    options?: { prefix?: string }
  ) {
    this.prefix = options?.prefix ?? "sf:rl"
  }

  async increment(key: string, windowSeconds: number): Promise<number> {
    return this.add(key, 1, windowSeconds)
  }

  async add(key: string, amount: number, windowSeconds: number): Promise<number> {
    const namespaced = `${this.prefix}:${key}`
    const value = await redisIncrBy(this.client, namespaced, amount)
    if (value === amount && this.client.expire) {
      await this.client.expire(namespaced, windowSeconds + 1)
    }
    return value
  }

  async peek(key: string): Promise<number> {
    const raw = await this.client.get(`${this.prefix}:${key}`)
    const value = Number(raw ?? "0")
    return Number.isFinite(value) ? value : 0
  }
}

async function redisIncrBy(client: RedisLike, key: string, amount: number): Promise<number> {
  if (amount === 1 && client.incr) {
    return client.incr(key)
  }
  if (client.incrby) {
    return client.incrby(key, amount)
  }
  if (client.incrBy) {
    return client.incrBy(key, amount)
  }

  const current = Number((await client.get(key)) ?? "0")
  const next = current + amount
  await client.set(key, String(next))
  return next
}

export function createRedisRateLimitStore(
  client: RedisLike,
  options?: { prefix?: string }
): RedisRateLimitStore {
  return new RedisRateLimitStore(client, options)
}
