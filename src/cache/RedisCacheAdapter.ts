import type { CacheAdapter, CacheEntry, CacheInspectEntry } from "../types"
import { deserializeCacheEntry, serializeCacheEntry } from "./serialize"

export type RedisLike = {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<unknown>
  del(...keys: string[]): Promise<unknown>
  expire?(key: string, seconds: number): Promise<unknown>
  incr?(key: string): Promise<number>
  incrby?(key: string, amount: number): Promise<number>
  incrBy?(key: string, amount: number): Promise<number>
  sadd?(key: string, ...members: string[]): Promise<unknown>
  sAdd?(key: string, members: string | string[]): Promise<unknown>
  smembers?(key: string): Promise<string[]>
  sMembers?(key: string): Promise<string[]>
  srem?(key: string, ...members: string[]): Promise<unknown>
  sRem?(key: string, members: string | string[]): Promise<unknown>
  pipeline?(): RedisPipeline
}

export type RedisPipeline = {
  set(key: string, value: string): unknown
  expire?(key: string, seconds: number): unknown
  sadd?(key: string, ...members: string[]): unknown
  sAdd?(key: string, member: string): unknown
  exec(): Promise<unknown>
}

export class RedisCacheAdapter implements CacheAdapter {
  readonly name = "redis"
  private readonly prefix: string

  constructor(
    private readonly client: RedisLike,
    options?: { prefix?: string }
  ) {
    this.prefix = options?.prefix ?? "sf"
  }

  async get(key: string): Promise<CacheEntry | null> {
    const raw = await this.client.get(this.entryKey(key))
    if (!raw) {
      return null
    }
    return deserializeCacheEntry(raw)
  }

  async set(key: string, value: CacheEntry, ttlSeconds?: number): Promise<void> {
    const serialized = serializeCacheEntry(value)
    const entryKey = this.entryKey(key)
    const batch = openPipeline(this.client)

    if (batch) {
      queueCacheWrites(batch, entryKey, serialized, key, value.tags, ttlSeconds, (tag) =>
        this.tagKey(tag)
      )
      await finishPipeline(batch)
      return
    }

    const pending: Promise<unknown>[] = [this.client.set(entryKey, serialized)]
    if (ttlSeconds && this.client.expire) {
      pending.push(this.client.expire(entryKey, ttlSeconds))
    }
    for (const tag of value.tags) {
      const tagKey = this.tagKey(tag)
      pending.push(redisSadd(this.client, tagKey, key))
      if (ttlSeconds && this.client.expire) {
        pending.push(this.client.expire(tagKey, ttlSeconds))
      }
    }
    await Promise.all(pending)
  }

  async delete(key: string): Promise<void> {
    const current = await this.get(key)
    await this.client.del(this.entryKey(key))
    if (!current) {
      return
    }
    for (const tag of current.tags) {
      await redisSrem(this.client, this.tagKey(tag), key)
    }
  }

  async deleteByTags(tags: string[]): Promise<void> {
    const keys = new Set<string>()
    for (const tag of tags) {
      const members = await redisSmembers(this.client, this.tagKey(tag))
      for (const member of members) {
        keys.add(member)
      }
    }
    await Promise.all([...keys].map((key) => this.delete(key)))
    for (const tag of tags) {
      await this.client.del(this.tagKey(tag))
    }
  }

  inspect(): CacheInspectEntry[] {
    return []
  }

  private entryKey(key: string) {
    return `${this.prefix}:entry:${key}`
  }

  private tagKey(tag: string) {
    return `${this.prefix}:tag:${tag}`
  }
}

function openPipeline(client: RedisLike): RedisPipeline | null {
  if (typeof client.pipeline !== "function") {
    return null
  }
  const batch = client.pipeline()
  if (!batch || typeof batch.exec !== "function" || typeof batch.set !== "function") {
    return null
  }
  return batch
}

function queueCacheWrites(
  target: Pick<RedisPipeline, "set" | "expire" | "sadd" | "sAdd">,
  entryKey: string,
  serialized: string,
  cacheKey: string,
  tags: string[],
  ttlSeconds: number | undefined,
  tagKey: (tag: string) => string
): void {
  target.set(entryKey, serialized)
  if (ttlSeconds && target.expire) {
    target.expire(entryKey, ttlSeconds)
  }
  for (const tag of tags) {
    const key = tagKey(tag)
    if (target.sadd) {
      target.sadd(key, cacheKey)
    } else if (target.sAdd) {
      target.sAdd(key, cacheKey)
    }
    if (ttlSeconds && target.expire) {
      target.expire(key, ttlSeconds)
    }
  }
}

async function finishPipeline(batch: RedisPipeline): Promise<void> {
  const results = await batch.exec()
  if (!Array.isArray(results)) {
    return
  }
  for (const item of results) {
    if (Array.isArray(item) && item[0]) {
      throw item[0]
    }
  }
}

async function redisSadd(client: RedisLike, key: string, member: string) {
  if (client.sadd) {
    await client.sadd(key, member)
    return
  }
  if (client.sAdd) {
    await client.sAdd(key, member)
  }
}

async function redisSrem(client: RedisLike, key: string, member: string) {
  if (client.srem) {
    await client.srem(key, member)
    return
  }
  if (client.sRem) {
    await client.sRem(key, member)
  }
}

async function redisSmembers(client: RedisLike, key: string): Promise<string[]> {
  if (client.smembers) {
    return client.smembers(key)
  }
  if (client.sMembers) {
    return client.sMembers(key)
  }
  return []
}

export function createRedisCacheAdapter(
  client: RedisLike,
  options?: { prefix?: string }
): RedisCacheAdapter {
  return new RedisCacheAdapter(client, options)
}
