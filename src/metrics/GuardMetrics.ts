import type { GuardEvent, GuardStats, TableStats } from "../types"

const EMPTY_TABLE: TableStats = {
  hits: 0,
  misses: 0,
  network: 0,
  invalidations: 0,
  bytes: 0,
}

export class GuardMetrics {
  private interceptedRequests = 0
  private networkRequests = 0
  private cacheHits = 0
  private staleHits = 0
  private revalidations = 0
  private dedupeHits = 0
  private cacheMisses = 0
  private invalidations = 0
  private realtimeInvalidations = 0
  private estimatedBytesAvoided = 0
  private responseBytesObserved = 0
  private largestResponseBytes = 0
  private rateLimited = 0
  private budgetExceeded = 0
  private concurrencyRejected = 0
  private readonly tables = new Map<string, TableStats>()

  intercept() {
    this.interceptedRequests += 1
  }

  network(responseBytes = 0, table?: string) {
    this.networkRequests += 1
    this.observeBytes(responseBytes)
    this.touch(table, { network: 1, bytes: responseBytes })
  }

  cacheHit(responseBytes = 0, table?: string) {
    this.cacheHits += 1
    this.estimatedBytesAvoided += responseBytes
    this.touch(table, { hits: 1 })
  }

  staleHit(responseBytes = 0, table?: string) {
    this.staleHits += 1
    this.cacheHit(responseBytes, table)
  }

  revalidate(table?: string) {
    this.revalidations += 1
    this.touch(table, {})
  }

  cacheMiss(table?: string) {
    this.cacheMisses += 1
    this.touch(table, { misses: 1 })
  }

  dedupeHit(responseBytes = 0) {
    this.dedupeHits += 1
    this.estimatedBytesAvoided += responseBytes
  }

  invalidate(count = 1, table?: string) {
    this.invalidations += count
    this.touch(table, { invalidations: count })
  }

  realtimeInvalidate(table?: string) {
    this.realtimeInvalidations += 1
    this.invalidate(1, table)
  }

  limited(reason: "rate_limit" | "budget" | "concurrency" | "bytes") {
    if (reason === "concurrency") {
      this.concurrencyRejected += 1
      return
    }
    if (reason === "budget" || reason === "bytes") {
      this.budgetExceeded += 1
      return
    }
    this.rateLimited += 1
  }

  observeBytes(responseBytes: number) {
    this.responseBytesObserved += responseBytes
    if (responseBytes > this.largestResponseBytes) {
      this.largestResponseBytes = responseBytes
    }
  }

  snapshot(): GuardStats {
    const considered = this.cacheHits + this.cacheMisses
    const byTable: Record<string, TableStats> = {}
    for (const [table, stats] of this.tables) {
      byTable[table] = { ...stats }
    }

    return {
      interceptedRequests: this.interceptedRequests,
      networkRequests: this.networkRequests,
      cacheHits: this.cacheHits,
      staleHits: this.staleHits,
      revalidations: this.revalidations,
      dedupeHits: this.dedupeHits,
      cacheMisses: this.cacheMisses,
      invalidations: this.invalidations,
      realtimeInvalidations: this.realtimeInvalidations,
      estimatedBytesAvoided: this.estimatedBytesAvoided,
      responseBytesObserved: this.responseBytesObserved,
      largestResponseBytes: this.largestResponseBytes,
      hitRate: considered === 0 ? 0 : this.cacheHits / considered,
      byTable,
      rateLimited: this.rateLimited,
      budgetExceeded: this.budgetExceeded,
      concurrencyRejected: this.concurrencyRejected,
    }
  }

  reset() {
    this.interceptedRequests = 0
    this.networkRequests = 0
    this.cacheHits = 0
    this.staleHits = 0
    this.revalidations = 0
    this.dedupeHits = 0
    this.cacheMisses = 0
    this.invalidations = 0
    this.realtimeInvalidations = 0
    this.estimatedBytesAvoided = 0
    this.responseBytesObserved = 0
    this.largestResponseBytes = 0
    this.rateLimited = 0
    this.budgetExceeded = 0
    this.concurrencyRejected = 0
    this.tables.clear()
  }

  private touch(table: string | undefined, delta: Partial<TableStats>) {
    if (!table) {
      return
    }
    const current = this.tables.get(table) ?? { ...EMPTY_TABLE }
    this.tables.set(table, {
      hits: current.hits + (delta.hits ?? 0),
      misses: current.misses + (delta.misses ?? 0),
      network: current.network + (delta.network ?? 0),
      invalidations: current.invalidations + (delta.invalidations ?? 0),
      bytes: current.bytes + (delta.bytes ?? 0),
    })
  }
}

export class EventLog {
  private readonly events: GuardEvent[] = []

  constructor(private readonly limit = 50) {}

  push(event: GuardEvent) {
    this.events.push(event)
    if (this.events.length > this.limit) {
      this.events.shift()
    }
  }

  list(): GuardEvent[] {
    return [...this.events]
  }

  clear() {
    this.events.length = 0
  }
}
