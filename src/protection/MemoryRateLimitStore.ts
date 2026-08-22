import type { RateLimitStore } from "../types"

type Counter = {
  value: number
  resetAt: number
}

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly counters = new Map<string, Counter>()

  async increment(key: string, windowSeconds: number): Promise<number> {
    return this.add(key, 1, windowSeconds)
  }

  async add(key: string, amount: number, windowSeconds: number): Promise<number> {
    const now = Date.now()
    const current = this.counters.get(key)
    if (!current || current.resetAt <= now) {
      const next = { value: amount, resetAt: now + windowSeconds * 1000 }
      this.counters.set(key, next)
      return next.value
    }
    current.value += amount
    return current.value
  }

  async peek(key: string): Promise<number> {
    const current = this.counters.get(key)
    if (!current || current.resetAt <= Date.now()) {
      return 0
    }
    return current.value
  }
}

export function createMemoryRateLimitStore(): MemoryRateLimitStore {
  return new MemoryRateLimitStore()
}
