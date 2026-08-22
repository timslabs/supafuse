import type { SupabaseClientOptions } from "@supabase/supabase-js"

export type GuardService =
  | "postgrest"
  | "auth"
  | "storage"
  | "realtime"
  | "functions"
  | "unknown"

export type GuardOperation =
  | "select"
  | "insert"
  | "update"
  | "delete"
  | "upsert"
  | "rpc"
  | "unknown"

export type AuthKind = "anonymous" | "authenticated" | "service_role" | "unknown"

export type RequestClassification = {
  service: GuardService
  method: string
  table?: string
  schema?: string
  rpc?: string
  operation: GuardOperation
  cacheable: boolean
  dedupable: boolean
}

export type AuthContext = {
  kind: AuthKind
  fingerprint: string
  subject?: string
}

export type NormalizedRequest = {
  method: string
  url: string
  origin: string
  pathname: string
  normalizedQuery: string
  rawHeaders: Record<string, string>
  semanticHeaders: Record<string, string>
  body: ArrayBuffer | null
  signal?: AbortSignal
  auth: AuthContext
}

export type BufferedResponse = {
  status: number
  statusText: string
  headers: Record<string, string>
  body: ArrayBuffer
}

export type CacheEntry = {
  status: number
  statusText: string
  headers: Record<string, string>
  body: ArrayBuffer | string
  createdAt: number
  expiresAt: number
  staleUntil?: number
  tags: string[]
  metadata?: {
    responseBytes?: number
    table?: string
    schema?: string
  }
}

export type CacheInspectEntry = {
  key?: string
  table?: string
  tags: string[]
  createdAt: number
  expiresAt: number
  staleUntil?: number
  bytes?: number
}

export type TableStats = {
  hits: number
  misses: number
  network: number
  invalidations: number
  bytes: number
}

export interface CacheAdapter {
  readonly name?: string
  get(key: string): Promise<CacheEntry | null>
  set(key: string, value: CacheEntry, ttlSeconds?: number): Promise<void>
  delete(key: string): Promise<void>
  deleteByTags?(tags: string[]): Promise<void>
  clear?(): Promise<void>
  inspect?(): Promise<CacheInspectEntry[]> | CacheInspectEntry[]
}

export type GuardEvent = {
  requestId: string
  table?: string
  schema?: string
  operation?: string
  durationMs?: number
  responseBytes?: number
  cacheKey?: string
  cacheHit?: boolean
  stale?: boolean
  source?: "mutation" | "realtime" | "manual" | "swr" | "ratelimit" | "budget" | "concurrency"
  tags?: string[]
}

export type GuardHooks = {
  onCacheHit?(event: GuardEvent): void
  onCacheMiss?(event: GuardEvent): void
  onDedupHit?(event: GuardEvent): void
  onRevalidate?(event: GuardEvent): void
  onInvalidation?(event: GuardEvent): void
  onLargeResponse?(event: GuardEvent): void
  onRateLimited?(event: GuardEvent): void
  onError?(event: GuardEvent & { error: unknown }): void
}

export type DedupeConfig = {
  enabled?: boolean
}

export type RealtimeInvalidationConfig = {
  enabled?: boolean
  schemas?: string[]
  tables?: string[]
}

export type CacheConfig = {
  enabled?: boolean
  ttl?: number
  staleWhileRevalidate?: number
  adapter?: CacheAdapter
  maxEntries?: number
  includeTables?: string[]
  excludeTables?: string[]
  cacheAuthenticated?: boolean
  strict?: boolean
  realtimeInvalidation?: boolean | RealtimeInvalidationConfig
}

export type RateLimitScope = "project" | "user" | "ip" | "table"

export type RateLimitStore = {
  increment(key: string, windowSeconds: number): Promise<number>
  add?(key: string, amount: number, windowSeconds: number): Promise<number>
  peek?(key: string): Promise<number>
}

export type RateLimitConfig = {
  requests: number
  window: number | string
  scope?: RateLimitScope[]
  store?: RateLimitStore
  count?: "network" | "all"
}

export type BudgetConfig = {
  maxRequestsPerMinute?: number
  maxBytesPerHour?: number
}

export type ProtectionConfig = {
  warnOnLargeResponses?: boolean
  largeResponseWarningBytes?: number
  rateLimit?: false | RateLimitConfig
  budget?: BudgetConfig
  maxConcurrentRequests?: number
  onExceeded?: "429" | "warn"
  strict?: boolean
}

export type GuardOptions = {
  dedupe?: boolean | DedupeConfig
  cache?: boolean | CacheConfig
  protection?: ProtectionConfig
  hooks?: GuardHooks
  debug?: boolean
}

export type GuardedClientOptions<SchemaName extends string = "public"> =
  SupabaseClientOptions<SchemaName> & GuardOptions

export type ResolvedGuardConfig = {
  defaultSchema: string
  projectId: string
  dedupeEnabled: boolean
  cacheEnabled: boolean
  cacheAuthenticated: boolean
  cacheStrict: boolean
  ttlSeconds: number
  staleWhileRevalidate: number
  maxEntries: number
  includeTables?: string[]
  excludeTables?: string[]
  adapter: CacheAdapter
  realtimeInvalidation: false | Required<Pick<RealtimeInvalidationConfig, "schemas" | "tables">> & {
    enabled: true
  }
  warnOnLargeResponses: boolean
  largeResponseWarningBytes: number
  protectionStore: RateLimitStore
  rateLimit: false | {
    requests: number
    windowSeconds: number
    scope: RateLimitScope[]
    store: RateLimitStore
    count: "network" | "all"
  }
  budget: {
    maxRequestsPerMinute?: number
    maxBytesPerHour?: number
  }
  maxConcurrentRequests: number | false
  onExceeded: "429" | "warn"
  protectionStrict: boolean
  hooks: GuardHooks
  debug: boolean
}

export type GuardStats = {
  interceptedRequests: number
  networkRequests: number
  cacheHits: number
  staleHits: number
  revalidations: number
  dedupeHits: number
  cacheMisses: number
  invalidations: number
  realtimeInvalidations: number
  estimatedBytesAvoided: number
  responseBytesObserved: number
  largestResponseBytes: number
  hitRate: number
  byTable: Record<string, TableStats>
  rateLimited: number
  budgetExceeded: number
  concurrencyRejected: number
}

export type GuardInspectReport = {
  adapter: string
  realtime: boolean
  cache: {
    enabled: boolean
    ttlSeconds: number
    staleWhileRevalidate: number
    cacheAuthenticated: boolean
  }
  protection: {
    rateLimit: false | { requests: number; windowSeconds: number; count: "network" | "all" }
    maxConcurrentRequests: number | false
    onExceeded: "429" | "warn"
  }
  stats: GuardStats
  recentEvents: GuardEvent[]
  entries: CacheInspectEntry[]
}

export type GuardController = {
  stats(): GuardStats
  inspect(): Promise<GuardInspectReport>
  resetStats(): void
  invalidate(tags: string[]): Promise<void>
  invalidateTable(table: string, schema?: string): Promise<void>
  clearCache(): Promise<void>
  disconnect(): Promise<void>
}
