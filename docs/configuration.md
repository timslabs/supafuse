# Configuration

Options for `createGuardedClient`. Guard fields are stripped before the rest is passed to `createClient`. Setup and examples: [README](../README.md).

```ts
import type { GuardedClientOptions } from "supafuse"

const options: GuardedClientOptions = {
  dedupe: true,
  cache: {},
  protection: {},
  hooks: {},
  debug: false,
}
```

Set `dedupe` or `cache` to `false` to turn that layer off. `true` uses defaults.

## Defaults

| | Value |
| --- | --- |
| `dedupe` | `true` |
| `cache.enabled` | `true` |
| `cache.ttl` | `30` (seconds) |
| `cache.maxEntries` | `500` |
| `cache.cacheAuthenticated` | `false` |
| `cache.staleWhileRevalidate` | `0` |
| `cache.strict` | `false` |
| `cache.realtimeInvalidation` | `false` |
| `cache.adapter` | `MemoryCacheAdapter` |
| `protection.rateLimit` | off |
| `protection.budget` | off |
| `protection.maxConcurrentRequests` | off |
| `protection.onExceeded` | `"429"` |
| `protection.strict` | `false` |
| `protection.warnOnLargeResponses` | `true` |
| `protection.largeResponseWarningBytes` | `2_000_000` |
| `debug` | `false` |

Default schema is `options.db.schema` if set, otherwise `"public"`.

## cache

```ts
type CacheConfig = {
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

type RealtimeInvalidationConfig = {
  enabled?: boolean
  schemas?: string[]
  tables?: string[]
}
```

| Field | |
| --- | --- |
| `ttl` | Fresh lifetime in seconds. |
| `staleWhileRevalidate` | Extra seconds after TTL. A stale body may be returned while one background refresh runs. |
| `maxEntries` | LRU cap for the default memory adapter. Ignored if you pass another adapter. |
| `includeTables` | If set, only these tables are cached. Values: `"products"` or `"public.products"`. |
| `excludeTables` | Never cache these tables. |
| `cacheAuthenticated` | Cache logged-in reads. Still isolated per user. Service role is never cached. |
| `strict` | Adapter `get`/`set`/`delete` errors throw instead of falling through to the network. |
| `adapter` | See [Adapters](../README.md#adapters). |
| `realtimeInvalidation` | `true` subscribes to the default schema, all tables. Object form lets you set `schemas` and `tables`. Empty `tables` means all tables in those schemas. |

If a table is in both `includeTables` and `excludeTables`, it is not cached (`exclude` is applied first).

## dedupe

```ts
dedupe?: boolean | { enabled?: boolean }
```

Only `GET`/`HEAD` PostgREST selects. Concurrent identical fingerprints share one in-flight request.

## protection

```ts
type ProtectionConfig = {
  warnOnLargeResponses?: boolean
  largeResponseWarningBytes?: number
  rateLimit?: false | RateLimitConfig
  budget?: BudgetConfig
  maxConcurrentRequests?: number
  onExceeded?: "429" | "warn"
  strict?: boolean
}

type RateLimitConfig = {
  requests: number
  window: number | string
  scope?: Array<"project" | "user" | "ip" | "table">
  store?: RateLimitStore
  count?: "network" | "all"
}

type BudgetConfig = {
  maxRequestsPerMinute?: number
  maxBytesPerHour?: number
}
```

| Field | |
| --- | --- |
| `rateLimit.requests` | Max counted requests per window. |
| `rateLimit.window` | Seconds as a number, or `"30s"`, `"1m"`, `"1h"`, `"500ms"`. |
| `rateLimit.scope` | Dimensions joined into the counter key. Default `["project", "user"]`. |
| `rateLimit.count` | `"network"` (default): cache hits and dedupe waiters do not count. `"all"`: every intercepted PostgREST call counts, before cache. |
| `rateLimit.store` | Default `MemoryRateLimitStore` (this process). Use `RedisRateLimitStore` across replicas. |
| `budget.maxRequestsPerMinute` | Separate 60s counter. |
| `budget.maxBytesPerHour` | Response-byte counter. Store must implement `add` and `peek`. |
| `maxConcurrentRequests` | In-flight network calls on this client instance. |
| `onExceeded` | `"429"` returns a synthetic PostgREST error. `"warn"` logs and allows the request. |
| `strict` | Store errors throw instead of failing open. |
| `warnOnLargeResponses` | `console.warn` plus `onLargeResponse` when a network body exceeds the threshold. |

### Rate-limit scopes

| Scope | Key material |
| --- | --- |
| `project` | Project ref parsed from the Supabase URL |
| `user` | Auth fingerprint (`anon`, or hash of `sub` + role) |
| `ip` | `x-forwarded-for` (first hop), else `cf-connecting-ip`, else `x-real-ip`, else `unknown` |
| `table` | `schema.table` |

`ip` is only useful on a server that forwards the client address.

### Stores

- `MemoryRateLimitStore` — default. Lost on process restart. Not shared across serverless isolates.
- `RedisRateLimitStore(client, { prefix?: "sf:rl" })` — needs `incr`/`incrby` (or get+set) and `expire` for TTL.

## hooks

See [API](api.md#hooks).

## debug

`debug: true` logs one line per PostgREST call: method, table, outcome (`HIT`, `MISS`, `DEDUPED`, `STALE`, `NETWORK`, `INVALIDATED`, `429`), size, and network duration when applicable.

## supabase-js options

Anything that is not `dedupe` / `cache` / `protection` / `hooks` / `debug` is forwarded:

```ts
createGuardedClient(url, key, {
  db: { schema: "app" },
  auth: { persistSession: false },
  global: {
    fetch: customFetch,
    headers: { "x-application-name": "web" },
  },
  cache: { ttl: 60 },
})
```

If `global.fetch` is set, the guard wraps that function. Otherwise it uses `globalThis.fetch`.
