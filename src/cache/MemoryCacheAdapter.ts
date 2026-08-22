import type { CacheAdapter, CacheEntry, CacheInspectEntry } from "../types"
import { bodyByteLength } from "../utils/bytes"

export class MemoryCacheAdapter implements CacheAdapter {
  readonly name = "memory"
  private readonly entries = new Map<string, CacheEntry>()
  private readonly tagIndex = new Map<string, Set<string>>()
  private readonly maxEntries: number

  constructor(options?: { maxEntries?: number }) {
    this.maxEntries = options?.maxEntries ?? 500
  }

  async get(key: string): Promise<CacheEntry | null> {
    const entry = this.entries.get(key)
    if (!entry) {
      return null
    }

    const liveUntil = entry.staleUntil ?? entry.expiresAt
    if (liveUntil <= Date.now()) {
      await this.delete(key)
      return null
    }

    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry
  }

  async set(key: string, value: CacheEntry, _ttlSeconds?: number): Promise<void> {
    const entry: CacheEntry = {
      ...value,
      createdAt: value.createdAt || Date.now(),
    }

    const previous = this.entries.get(key)
    if (previous) {
      this.unindex(key, previous.tags)
    }

    this.entries.delete(key)
    this.entries.set(key, entry)
    this.index(key, entry.tags)
    this.evictIfNeeded()
  }

  async delete(key: string): Promise<void> {
    const entry = this.entries.get(key)
    if (!entry) {
      return
    }
    this.entries.delete(key)
    this.unindex(key, entry.tags)
  }

  async deleteByTags(tags: string[]): Promise<void> {
    const keys = new Set<string>()
    for (const tag of tags) {
      const tagged = this.tagIndex.get(tag)
      if (!tagged) {
        continue
      }
      for (const key of tagged) {
        keys.add(key)
      }
    }

    await Promise.all([...keys].map((key) => this.delete(key)))
  }

  async clear(): Promise<void> {
    this.entries.clear()
    this.tagIndex.clear()
  }

  size(): number {
    return this.entries.size
  }

  inspect(): CacheInspectEntry[] {
    return [...this.entries.entries()].map(([key, entry]) => ({
      key,
      table: entry.metadata?.table,
      tags: entry.tags,
      createdAt: entry.createdAt,
      expiresAt: entry.expiresAt,
      staleUntil: entry.staleUntil,
      bytes: bodyByteLength(entry.body),
    }))
  }

  private index(key: string, tags: string[]) {
    for (const tag of tags) {
      const keys = this.tagIndex.get(tag) ?? new Set<string>()
      keys.add(key)
      this.tagIndex.set(tag, keys)
    }
  }

  private unindex(key: string, tags: string[]) {
    for (const tag of tags) {
      const keys = this.tagIndex.get(tag)
      if (!keys) {
        continue
      }
      keys.delete(key)
      if (keys.size === 0) {
        this.tagIndex.delete(tag)
      }
    }
  }

  private evictIfNeeded() {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) {
        break
      }
      const entry = this.entries.get(oldest)
      this.entries.delete(oldest)
      if (entry) {
        this.unindex(oldest, entry.tags)
      }
    }
  }
}
