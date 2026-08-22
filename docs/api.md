# API

Public types and methods. Setup and examples: [README](../README.md). Option defaults: [configuration](configuration.md).

## createGuardedClient

```ts
function createGuardedClient<Database>(
  supabaseUrl: string,
  supabaseKey: string,
  options?: GuardedClientOptions
): GuardedSupabaseClient<Database>
```

Returns a `supabase-js` client with an extra `guard` controller. Generics match `createClient`.

Peer dependency: `@supabase/supabase-js` ^2.45. Requires a global `fetch` (Node 18+).

## supabase.guard

```ts
type GuardController = {
  stats(): GuardStats
  inspect(): Promise<GuardInspectReport>
  resetStats(): void
  invalidate(tags: string[]): Promise<void>
  invalidateTable(table: string, schema?: string): Promise<void>
  clearCache(): Promise<void>
  disconnect(): Promise<void>
}
```

### stats()

Local counters for this client instance. Not sent anywhere.

| Field | |
| --- | --- |
| `interceptedRequests` | PostgREST and passthrough calls seen by the wrapper |
| `networkRequests` | Calls that reached Supabase (including after a miss) |
| `cacheHits` | Fresh or stale cache hits |
| `staleHits` | Subset of hits served while a background refresh ran |
| `revalidations` | Background refreshes started |
| `dedupeHits` | Callers that joined an in-flight request |
| `cacheMisses` | Cacheable reads with no entry |
| `invalidations` | Tag invalidations applied |
| `realtimeInvalidations` | Invalidations from postgres_changes |
| `estimatedBytesAvoided` | Sum of bodies served from cache or dedupe |
| `responseBytesObserved` | Sum of network response bodies |
| `largestResponseBytes` | Largest network body seen |
| `hitRate` | `cacheHits / (cacheHits + cacheMisses)`, or `0` |
| `byTable` | `{ hits, misses, network, invalidations, bytes }` per table |
| `rateLimited` | 429s (or warns) from `rateLimit` |
| `budgetExceeded` | Request or byte budget |
| `concurrencyRejected` | `maxConcurrentRequests` |

### inspect()

```ts
{
  adapter: string
  realtime: boolean
  cache: { enabled, ttlSeconds, staleWhileRevalidate, cacheAuthenticated }
  protection: { rateLimit, maxConcurrentRequests, onExceeded }
  stats: GuardStats
  recentEvents: GuardEvent[]  // last 50
  entries: CacheInspectEntry[] // memory adapter only; Redis/Upstash: []
}
```

### invalidate / invalidateTable

Cache entries are tagged:

| Tag | Example |
| --- | --- |
| `table:<name>` | `table:products` |
| `table:<schema>.<name>` | `table:public.products` |
| `schema:<schema>` | `schema:public` |
| `user:<fingerprint>` | `user:anon` |
| `project:<ref>` | `project:abcdefgh` |
| `operation:<op>` | `operation:select` |

`invalidateTable("products")` uses the client default schema and deletes both `table:public.products` and `table:products`.

Adapters without `deleteByTags` ignore these calls.

## 429 body

When `protection.onExceeded` is `"429"` (default):

```http
HTTP/429 Too Many Requests
content-type: application/json
retry-after: <seconds>
x-supafuse-reason: rate_limit | budget | concurrency | bytes
```

```json
{
  "code": "SUPAFUSE_RATE_LIMITED",
  "message": "[supafuse] Supabase request rate limit exceeded.",
  "details": {
    "reason": "rate_limit",
    "limit": 100,
    "remaining": 0,
    "table": "products"
  },
  "hint": "Run createGuardedClient on the server and raise protection.rateLimit only if your Supabase plan allows it."
}
```

`supabase-js` surfaces this as `{ data: null, error }`. Messages differ for budget (`Per-minute…` / `Hourly… egress…`) and concurrency (`Too many concurrent…`).

## Hooks

```ts
type GuardHooks = {
  onCacheHit?(event: GuardEvent): void
  onCacheMiss?(event: GuardEvent): void
  onDedupHit?(event: GuardEvent): void
  onRevalidate?(event: GuardEvent): void
  onInvalidation?(event: GuardEvent): void
  onLargeResponse?(event: GuardEvent): void
  onRateLimited?(event: GuardEvent): void
  onError?(event: GuardEvent & { error: unknown }): void
}

type GuardEvent = {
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
```

Hooks are synchronous. Throw inside a hook and it will propagate.

## CacheAdapter

```ts
interface CacheAdapter {
  readonly name?: string
  get(key: string): Promise<CacheEntry | null>
  set(key: string, value: CacheEntry, ttlSeconds?: number): Promise<void>
  delete(key: string): Promise<void>
  deleteByTags?(tags: string[]): Promise<void>
  clear?(): Promise<void>
  inspect?(): Promise<CacheInspectEntry[]> | CacheInspectEntry[]
}
```

Built-ins: `MemoryCacheAdapter`, `RedisCacheAdapter`, `UpstashCacheAdapter`. Factories: `createRedisCacheAdapter`, `createUpstashCacheAdapter`.

`UpstashCacheAdapter` options: `{ url, token, prefix?, fetch? }`. Uses the Upstash REST pipeline; `inspect()` returns `[]`.

## RateLimitStore

```ts
type RateLimitStore = {
  increment(key: string, windowSeconds: number): Promise<number>
  add?(key: string, amount: number, windowSeconds: number): Promise<number>
  peek?(key: string): Promise<number>
}
```

`increment` is required. `add` + `peek` are required for `budget.maxBytesPerHour`.

Built-ins: `MemoryRateLimitStore`, `RedisRateLimitStore`. Factories: `createMemoryRateLimitStore`, `createRedisRateLimitStore`.

## createGuardedFetch

Low-level fetch wrapper used by `createGuardedClient`. Prefer `createGuardedClient` unless you are not using `createClient`.

```ts
function createGuardedFetch(
  baseFetch: typeof fetch,
  config: ResolvedGuardConfig
): {
  fetch: typeof fetch
  controller: GuardController
  attachRealtime(host: { channel, removeChannel }): void
}
```

`ResolvedGuardConfig` is the fully filled config object (adapters, numeric windows, resolved realtime). There is no public helper to build it; construct it only if you already have one from tests or internals.

## Other exports

`classifyRequest`, `createRequestFingerprint`, `normalizeUrl`, `normalizeSearchParams`, `RealtimeInvalidator` are available for tests and custom wiring. Typical apps only need `createGuardedClient` and the adapters.
