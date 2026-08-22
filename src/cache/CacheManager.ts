import type {
  BufferedResponse,
  CacheAdapter,
  CacheEntry,
  CacheInspectEntry,
  GuardEvent,
  GuardHooks,
  RequestClassification,
} from "../types"
import { bodyByteLength } from "../utils/bytes"
import { cacheEntryToBuffered } from "../utils/response"

export type CacheLookup = {
  buffered: BufferedResponse
  stale: boolean
}

export class CacheManager {
  constructor(
    private readonly adapter: CacheAdapter,
    private readonly hooks: GuardHooks,
    private readonly strict: boolean,
    private readonly staleWhileRevalidate: number
  ) {}

  async get(
    key: string,
    event: { requestId: string; table?: string; schema?: string }
  ): Promise<CacheLookup | null> {
    try {
      const entry = await this.adapter.get(key)
      if (!entry) {
        return null
      }

      const now = Date.now()
      const staleUntil = entry.staleUntil ?? entry.expiresAt

      if (now < entry.expiresAt) {
        return { buffered: cacheEntryToBuffered(entry), stale: false }
      }

      if (now < staleUntil) {
        return { buffered: cacheEntryToBuffered(entry), stale: true }
      }

      await this.adapter.delete(key)
      return null
    } catch (error) {
      this.hooks.onError?.({ ...event, error })
      if (this.strict) {
        throw error
      }
      return null
    }
  }

  async set(
    key: string,
    buffered: BufferedResponse,
    tags: string[],
    ttlSeconds: number,
    classification: RequestClassification
  ): Promise<void> {
    const now = Date.now()
    const expiresAt = now + ttlSeconds * 1000
    const staleUntil = expiresAt + this.staleWhileRevalidate * 1000
    const lifetimeSeconds = Math.max(
      1,
      Math.ceil((staleUntil - now) / 1000)
    )

    const entry: CacheEntry = {
      status: buffered.status,
      statusText: buffered.statusText,
      headers: buffered.headers,
      body: buffered.body,
      createdAt: now,
      expiresAt,
      staleUntil,
      tags,
      metadata: {
        responseBytes: bodyByteLength(buffered.body),
        table: classification.table,
        schema: classification.schema,
      },
    }

    try {
      await this.adapter.set(key, entry, lifetimeSeconds)
    } catch (error) {
      this.hooks.onError?.({
        requestId: "cache-set",
        table: classification.table,
        schema: classification.schema,
        cacheKey: key,
        error,
      })
      if (this.strict) {
        throw error
      }
    }
  }

  async invalidate(
    tags: string[],
    event: Pick<GuardEvent, "requestId" | "table" | "source">
  ): Promise<number> {
    if (tags.length === 0) {
      return 0
    }

    try {
      if (this.adapter.deleteByTags) {
        await this.adapter.deleteByTags(tags)
      } else {
        return 0
      }
      this.hooks.onInvalidation?.({
        ...event,
        tags,
      })
      return tags.length
    } catch (error) {
      this.hooks.onError?.({ ...event, tags, error })
      if (this.strict) {
        throw error
      }
      return 0
    }
  }

  async clear(): Promise<void> {
    if (!this.adapter.clear) {
      return
    }
    try {
      await this.adapter.clear()
    } catch (error) {
      this.hooks.onError?.({ requestId: "cache-clear", error })
      if (this.strict) {
        throw error
      }
    }
  }

  async inspect(): Promise<CacheInspectEntry[]> {
    if (!this.adapter.inspect) {
      return []
    }
    return this.adapter.inspect()
  }
}
