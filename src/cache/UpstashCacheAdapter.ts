import type { CacheAdapter, CacheEntry, CacheInspectEntry } from "../types"
import { deserializeCacheEntry, serializeCacheEntry } from "./serialize"

export type UpstashCacheAdapterOptions = {
  url: string
  token: string
  prefix?: string
  fetch?: typeof fetch
}

export class UpstashCacheAdapter implements CacheAdapter {
  readonly name = "upstash"
  private readonly prefix: string
  private readonly fetchImpl: typeof fetch
  private readonly pipelineUrl: string

  constructor(private readonly options: UpstashCacheAdapterOptions) {
    this.prefix = options.prefix ?? "sf"
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis)
    this.pipelineUrl = `${options.url.replace(/\/+$/, "")}/pipeline`
  }

  async get(key: string): Promise<CacheEntry | null> {
    const raw = await this.command<string | null>(["GET", this.entryKey(key)])
    if (!raw) {
      return null
    }
    return deserializeCacheEntry(raw)
  }

  async set(key: string, value: CacheEntry, ttlSeconds?: number): Promise<void> {
    const serialized = serializeCacheEntry(value)
    const commands: (string | number)[][] = [["SET", this.entryKey(key), serialized]]
    if (ttlSeconds) {
      commands[0]?.push("EX", ttlSeconds)
    }

    for (const tag of value.tags) {
      const tagKey = this.tagKey(tag)
      commands.push(["SADD", tagKey, key])
      if (ttlSeconds) {
        commands.push(["EXPIRE", tagKey, ttlSeconds])
      }
    }

    await this.pipeline(commands)
  }

  async delete(key: string): Promise<void> {
    const current = await this.get(key)
    const commands: (string | number)[][] = [["DEL", this.entryKey(key)]]
    if (current) {
      for (const tag of current.tags) {
        commands.push(["SREM", this.tagKey(tag), key])
      }
    }
    await this.pipeline(commands)
  }

  async deleteByTags(tags: string[]): Promise<void> {
    const keys = new Set<string>()
    for (const tag of tags) {
      const members = (await this.command<string[]>(["SMEMBERS", this.tagKey(tag)])) ?? []
      for (const member of members) {
        keys.add(member)
      }
    }
    await Promise.all([...keys].map((key) => this.delete(key)))
    if (tags.length > 0) {
      await this.command(["DEL", ...tags.map((tag) => this.tagKey(tag))])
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

  private async command<T>(command: (string | number)[]): Promise<T> {
    const results = await this.pipeline([command])
    return results[0] as T
  }

  private async pipeline(commands: (string | number)[][]): Promise<unknown[]> {
    const response = await this.fetchImpl(this.pipelineUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.options.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(commands),
    })

    const payload = (await response.json().catch(() => null)) as unknown
    if (!response.ok || !Array.isArray(payload)) {
      const error = (payload as { error?: unknown } | null)?.error
      throw new Error(
        `[supafuse] Upstash request failed (${response.status})${error ? `: ${String(error)}` : ""}`
      )
    }

    return payload.map((item, index) => {
      const entry = item as { result?: unknown; error?: unknown } | null
      if (entry && entry.error !== undefined) {
        throw new Error(
          `[supafuse] Upstash ${String(commands[index]?.[0] ?? "command")} error: ${String(entry.error)}`
        )
      }
      return entry?.result
    })
  }
}

export function createUpstashCacheAdapter(
  options: UpstashCacheAdapterOptions
): UpstashCacheAdapter {
  return new UpstashCacheAdapter(options)
}
